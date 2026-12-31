import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { syncQuoteFromFeishu } from './quote-store-inbound-sync.js'
import { updateLocalQuoteFieldsInFeishu, updateLocalQuoteStatusInFeishu } from './quote-store-outbound.js'

const connectionString = process.env.AIBJ_SYNC_ISOLATED_DB === '1' ? process.env.TEST_DATABASE_URL : undefined
const syntheticConfig = () => loadConfig({
  NODE_ENV: 'test', FEISHU_APP_ID: 'sync-p2-isolated', FEISHU_APP_SECRET: 'synthetic',
  FEISHU_QUOTE_BASE_TOKEN: 'synthetic-base', FEISHU_QUOTE_TABLE_ID: 'synthetic-table',
})
async function fixture(t: TestContext, max = 2) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(new URL(connectionString!).hostname, '127.0.0.1')
  assert.match(new URL(connectionString!).pathname, /^\/aibj_ci_/)
  const admin = new Pool({ connectionString })
  const schema = `sync_p2_${randomUUID().replaceAll('-', '')}`
  await admin.query(`CREATE SCHEMA ${schema}`)
  const pool = new Pool({
    connectionString, max, connectionTimeoutMillis: 250,
    options: `-c search_path=${schema} -c statement_timeout=5000`,
  })
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  for (const table of ['quotes', 'users', 'audit_logs', 'outbox_messages', 'jobs',
    'quote_snapshots', 'feishu_record_links', 'quote_quoter_access', 'file_assets']) {
    // Copy all real migrated columns and constraints; do not invent test-only tables.
    await pool.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  return pool
}

async function insertQuote(pool: Pool, localDescription: unknown = '本地待发描述') {
  const id = randomUUID(), recordId = `rec${id.replaceAll('-', '')}`
  const fields = { 产品描述: localDescription, 产品图片: [], 材质: 'S925', 款式: '项链', 业务状态: '业务确认', 报价ID: recordId, 本地版本: 7 }
  await pool.query(`INSERT INTO quotes(id,feishu_record_id,status,payload,version,sync_status)
    VALUES($1,$2,'business_confirmation',$3,7,'pending')`, [id, recordId, { fields }])
  await pool.query(`INSERT INTO feishu_record_links(entity_type,entity_id,app_token,table_id,record_id,last_seen_revision)
    VALUES('quote',$1,'synthetic-base','synthetic-table',$2,1)`, [id, recordId])
  return { id, recordId, fields }
}
async function pendingWrite(pool: Pool, id: string, scope: string, channel: string, status: string) {
  const topic = scope === 'status' ? 'quote.status.changed' : `feishu.quote.${scope}.update`
  const jobType = scope === 'status' ? 'feishu.quote.status.update' : topic
  if (channel === 'outbox') return (await pool.query(
    `INSERT INTO outbox_messages(topic,aggregate_type,aggregate_id,payload,status,last_error)
     VALUES($1,'quote',$2,$3,$4,'synthetic-preserved-error') RETURNING id`,
    [topic, id, { quoteId: id }, status])).rows[0].id as string
  return (await pool.query(`INSERT INTO jobs(job_type,payload,status,last_error)
    VALUES($1,$2,$3,'synthetic-preserved-error') RETURNING id`,
  [jobType, { quoteId: id }, status])).rows[0].id as string
}

test('a real one-connection pool can deliver a local image and release its advisory lock', {
  skip: !connectionString, timeout: 15000,
}, async t => {
  const pool = await fixture(t, 1)
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-sync-p2-image-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const config = { ...syntheticConfig(), BUSINESS_DATA_DIR: directory }
  const quote = await insertQuote(pool)
  const assetId = randomUUID()
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH1cAAAAASUVORK5CYII=', 'base64')
  await writeFile(path.join(directory, 'local.png'), bytes)
  await pool.query(`INSERT INTO file_assets(id,storage_path,original_name,content_type,byte_size,sha256,access_scope)
    VALUES($1,'local.png','原图.png','image/png',$2,'synthetic','private')`, [assetId, bytes.length])
  await pool.query(`UPDATE quotes SET payload=jsonb_set(payload,'{fields,产品图片}',$2) WHERE id=$1`,
    [quote.id, JSON.stringify([{ asset_id: assetId, name: '原图.png' }])])
  const outboxId = await pendingWrite(pool, quote.id, 'product', 'outbox', 'running')
  let uploads = 0, writes = 0
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
    if (String(input).includes('/medias/upload_all')) {
      assert.ok(init?.body instanceof FormData)
      const file = init.body.get('file')
      assert.ok(file instanceof Blob)
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes)
      uploads++
      return Response.json({ code: 0, data: { file_token: 'synthetic-uploaded-token' } })
    }
    assert.equal(init?.method, 'PUT')
    const fields = JSON.parse(String(init.body)).fields
    assert.deepEqual(fields.产品图片, [{ file_token: 'synthetic-uploaded-token' }])
    writes++
    return Response.json({ code: 0, data: {} })
  })
  await updateLocalQuoteFieldsInFeishu(pool, config, quote.id, { outboxId })
  assert.equal(uploads, 1)
  assert.equal(writes, 1)
  assert.equal(pool.totalCount, 1)
  assert.equal(pool.waitingCount, 0)
  const saved = (await pool.query('SELECT payload,sync_status FROM quotes WHERE id=$1', [quote.id])).rows[0]
  assert.equal(saved.payload.fields.产品图片[0].asset_id, assetId)
  assert.equal(saved.payload.fields.产品图片[0].file_token, 'synthetic-uploaded-token')
  assert.equal(saved.sync_status, 'synced')
  assert.equal((await pool.query('SELECT status FROM outbox_messages WHERE id=$1', [outboxId])).rows[0].status, 'completed')
  assert.equal((await pool.query(`SELECT count(*)::int AS count FROM pg_locks
    WHERE locktype='advisory' AND pid=pg_backend_pid()`)).rows[0].count, 0)
})

test('a real quote sync uploads a replaced CAD image and writes only the CAD attachment field', {
  skip: !connectionString, timeout: 15000,
}, async t => {
  const pool = await fixture(t, 1)
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-sync-p2-cad-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const config = { ...syntheticConfig(), BUSINESS_DATA_DIR: directory }
  const quote = await insertQuote(pool)
  const assetId = randomUUID()
  const bytes = Buffer.from('cad-image-bytes')
  await writeFile(path.join(directory, 'replacement-cad.png'), bytes)
  await pool.query("INSERT INTO file_assets(id,storage_path,original_name,content_type,byte_size,sha256,access_scope) VALUES($1,'replacement-cad.png','替换CAD图.png','image/png',$2,'synthetic','quote')", [assetId, bytes.length])
  await pool.query("UPDATE quotes SET payload=jsonb_set(payload,'{fields,CAD图}',$2) WHERE id=$1", [quote.id, JSON.stringify([{ asset_id: assetId, name: '替换CAD图.png' }])])
  const outboxId = await pendingWrite(pool, quote.id, 'product', 'outbox', 'running')
  let uploads = 0, writes = 0
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
    if (String(input).includes('/medias/upload_all')) {
      assert.ok(init?.body instanceof FormData)
      const file = init.body.get('file')
      assert.ok(file instanceof Blob)
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes)
      uploads++
      return Response.json({ code: 0, data: { file_token: 'synthetic-cad-token' } })
    }
    assert.equal(init?.method, 'PUT')
    const fields = JSON.parse(String(init.body)).fields
    assert.deepEqual(fields.CAD图, [{ file_token: 'synthetic-cad-token' }])
    assert.equal(fields.产品图片, undefined)
    writes++
    return Response.json({ code: 0, data: {} })
  })
  await updateLocalQuoteFieldsInFeishu(pool, config, quote.id, { outboxId, syncCadImages: true })
  assert.equal(uploads, 1)
  assert.equal(writes, 1)
  const saved = (await pool.query('SELECT payload,sync_status FROM quotes WHERE id=$1', [quote.id])).rows[0]
  assert.equal(saved.payload.fields.CAD图[0].asset_id, assetId)
  assert.equal(saved.payload.fields.CAD图[0].file_token, 'synthetic-cad-token')
  assert.deepEqual(saved.payload.fields.产品图片, [])
  assert.equal(saved.sync_status, 'synced')
})

test('inbound keeps unresolved status and description work separate, including dead letters and standalone jobs', {
  skip: !connectionString, timeout: 30000,
}, async t => {
  const pool = await fixture(t)
  let remote: Record<string, unknown> = {}, recordId = '', writes = 0
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
    if (init?.method === 'PUT') { writes++; return Response.json({ code: 0, data: {} }) }
    assert.match(String(input), /\/records\/batch_get/)
    return Response.json({ code: 0, data: { records: [{ record_id: recordId, fields: remote }] } })
  })
  for (const channel of ['outbox', 'job']) for (const scope of ['product', 'description', 'status']) {
    for (const status of ['pending', 'retrying', 'running', 'dead_letter', 'completed', 'archived']) {
      await t.test(`${channel}/${scope}/${status}`, async () => {
        const quote = await insertQuote(pool)
        recordId = quote.recordId
        const unresolved = !['completed', 'archived'].includes(status)
        remote = { ...quote.fields, 产品描述: '远端旧描述', 材质: 'K金', 本地版本: 100,
          业务状态: scope === 'status' ? '报价审核' : '业务确认' }
        const pendingId = await pendingWrite(pool, quote.id, scope, channel, status)
        const beforeWrites = writes
        await syncQuoteFromFeishu(pool, syntheticConfig(), recordId, '2')
        const saved = (await pool.query('SELECT payload,status,sync_status FROM quotes WHERE id=$1', [quote.id])).rows[0]
        assert.equal(saved.sync_status, unresolved ? 'pending' : 'synced')
        assert.equal(saved.payload.fields.产品描述,
          unresolved && scope !== 'status' ? '本地待发描述' : '远端旧描述')
        assert.equal(saved.status, scope === 'status' && !unresolved ? 'quote_review' : 'business_confirmation')
        if (scope === 'product' && unresolved) assert.equal(saved.payload.fields.材质, 'S925')
        assert.equal(writes - beforeWrites, unresolved ? 0 : 1, 'metadata delivery cannot complete unresolved business work')
        const pending = (await pool.query(`SELECT status,last_error FROM ${channel === 'outbox' ? 'outbox_messages' : 'jobs'} WHERE id=$1`, [pendingId])).rows[0]
        assert.equal(pending.status, status)
        assert.equal(pending.last_error, 'synthetic-preserved-error')
      })
    }
  }
})

test('a dead-letter description preserves an explicitly cleared local description', { skip: !connectionString }, async t => {
  const pool = await fixture(t)
  const quote = await insertQuote(pool, '')
  await pendingWrite(pool, quote.id, 'description', 'outbox', 'dead_letter')
  t.mock.method(globalThis, 'fetch', async (input: unknown) => Response.json(
    String(input).includes('/auth/') ? { tenant_access_token: 'synthetic' } :
      { code: 0, data: { records: [{ record_id: quote.recordId, fields: { ...quote.fields, 产品描述: '远端旧文字' } }] } }))
  await syncQuoteFromFeishu(pool, syntheticConfig(), quote.recordId, '2')
  const saved = (await pool.query('SELECT payload,sync_status FROM quotes WHERE id=$1', [quote.id])).rows[0]
  assert.equal(saved.payload.fields.产品描述, '')
  assert.equal(saved.sync_status, 'pending')
})

for (const scope of ['description', 'status']) {
  test(`an already-seen inbound event repairs an old synced flag with unresolved ${scope} work`, {
    skip: !connectionString,
  }, async t => {
    const pool = await fixture(t)
    const quote = await insertQuote(pool)
    await pendingWrite(pool, quote.id, scope, 'outbox', 'dead_letter')
    await pool.query("UPDATE quotes SET sync_status='synced' WHERE id=$1", [quote.id])
    const remote = { ...quote.fields, 产品描述: '远端旧文字', 业务状态: '报价审核', 本地版本: 100 }
    t.mock.method(globalThis, 'fetch', async (input: unknown) => Response.json(
      String(input).includes('/auth/') ? { tenant_access_token: 'synthetic' } :
        { code: 0, data: { records: [{ record_id: quote.recordId, fields: remote }] } }))
    assert.deepEqual(await syncQuoteFromFeishu(pool, syntheticConfig(), quote.recordId, '1'), { applied: false })
    const saved = (await pool.query('SELECT payload,status,sync_status,version FROM quotes WHERE id=$1', [quote.id])).rows[0]
    assert.equal(saved.sync_status, 'pending')
    assert.deepEqual(saved.payload.fields, quote.fields)
    assert.equal(saved.status, 'business_confirmation')
    assert.equal(Number(saved.version), 7)
  })
}

test('new pending work during the metadata response cannot be marked synced afterward', { skip: !connectionString }, async t => {
  const pool = await fixture(t)
  const quote = await insertQuote(pool)
  let injected = false
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
    if (init?.method === 'PUT') {
      await pendingWrite(pool, quote.id, 'description', 'outbox', 'pending')
      injected = true
      return Response.json({ code: 0, data: {} })
    }
    return Response.json({ code: 0, data: { records: [{ record_id: quote.recordId, fields: quote.fields }] } })
  })
  await syncQuoteFromFeishu(pool, syntheticConfig(), quote.recordId, '2')
  assert.equal(injected, true)
  assert.equal((await pool.query('SELECT sync_status FROM quotes WHERE id=$1', [quote.id])).rows[0].sync_status, 'pending')
})

for (const delivery of ['product', 'status']) for (const initial of ['pending', 'synced']) {
  test(`${delivery} completion preserves another dead letter even with an initial ${initial} flag`, { skip: !connectionString }, async t => {
    const pool = await fixture(t)
    const quote = await insertQuote(pool)
    await pool.query('UPDATE quotes SET sync_status=$2 WHERE id=$1', [quote.id, initial])
    const other = delivery === 'product' ? 'status' : 'description'
    const otherId = await pendingWrite(pool, quote.id, other, 'outbox', 'dead_letter')
    const outboxId = await pendingWrite(pool, quote.id, delivery, 'outbox', 'running')
    t.mock.method(globalThis, 'fetch', async (input: unknown) => Response.json(
      String(input).includes('/auth/') ? { tenant_access_token: 'synthetic' } : { code: 0, data: {} }))
    const send = delivery === 'product' ? updateLocalQuoteFieldsInFeishu : updateLocalQuoteStatusInFeishu
    await send(pool, syntheticConfig(), quote.id, { outboxId })
    assert.equal((await pool.query('SELECT status FROM outbox_messages WHERE id=$1', [outboxId])).rows[0].status, 'completed')
    assert.equal((await pool.query('SELECT sync_status FROM quotes WHERE id=$1', [quote.id])).rows[0].sync_status, 'pending')
    assert.deepEqual((await pool.query('SELECT status,last_error FROM outbox_messages WHERE id=$1', [otherId])).rows[0],
      { status: 'dead_letter', last_error: 'synthetic-preserved-error' })
  })
}
