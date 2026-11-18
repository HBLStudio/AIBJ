import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { updateLocalQuoteFieldsInFeishu, updateLocalQuoteStatusInFeishu } from './quote-store-outbound.js'
import { syncQuoteFromFeishu } from './quote-store-inbound-sync.js'

const connectionString = process.env.AIBJ_SYNC_ISOLATED_DB === '1' ? process.env.TEST_DATABASE_URL : undefined
function gate() {
  let resolve = () => {}
  const promise = new Promise<void>(done => { resolve = done })
  return { resolve, promise }
}
test('quote deliveries and inbound reads serialize using actual PostgreSQL advisory locks', { skip: !connectionString, timeout: 15000 }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(new URL(connectionString!).hostname, '127.0.0.1')
  assert.match(new URL(connectionString!).pathname, /^\/aibj_ci_/)
  const admin = new Pool({ connectionString })
  const schema = `sync_quote_${randomUUID().replaceAll('-', '')}`
  await admin.query(`CREATE SCHEMA ${schema}`)
  const pool = new Pool({ connectionString, max: 6, application_name: schema, options: `-c search_path=${schema} -c statement_timeout=5000` })
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  for (const table of ['quotes', 'users', 'audit_logs', 'outbox_messages', 'jobs', 'quote_snapshots', 'feishu_record_links', 'quote_quoter_access']) {
    await pool.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'synthetic-sync-db', FEISHU_APP_SECRET: 'synthetic',
    FEISHU_QUOTE_BASE_TOKEN: 'synthetic-base', FEISHU_QUOTE_TABLE_ID: 'synthetic-table' })
  const id = randomUUID(), recordId = 'recSyncPg'
  let remote = { 产品描述: '旧描述', 报价ID: recordId, 业务状态: '业务确认', 材质: 'S925', 款式: '项链', 本地版本: 1 }
  const writes: string[] = []
  let beforeWrite: (() => Promise<void>) | undefined
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
    if (init?.method === 'PUT') {
      const fields = JSON.parse(String(init.body)).fields
      await beforeWrite?.()
      Object.assign(remote, fields)
      if (fields.产品描述) writes.push(fields.产品描述)
      return Response.json({ code: 0, data: {} })
    }
    assert.match(String(input), /\/records\/batch_get/)
    return Response.json({ code: 0, data: { records: [{ record_id: recordId, fields: structuredClone(remote) }] } })
  })
  await pool.query(`INSERT INTO quotes(id,feishu_record_id,status,payload,version,sync_status)
    VALUES($1,$2,'business_confirmation',$3,1,'pending')`, [id, recordId, { fields: remote }])
  await pool.query(`INSERT INTO feishu_record_links(entity_type,entity_id,app_token,table_id,record_id,last_seen_revision)
    VALUES('quote',$1,'synthetic-base','synthetic-table',$2,100)`, [id, recordId])
  const started = gate(), release = gate()
  beforeWrite = async () => { beforeWrite = undefined; started.resolve(); await release.promise }
  const first = updateLocalQuoteFieldsInFeishu(pool, config, id).catch(error => error)
  await started.promise
  await pool.query(`UPDATE quotes SET version=2,payload=jsonb_set(payload,'{fields,产品描述}','"新描述"'),sync_status='pending' WHERE id=$1`, [id])
  const second = updateLocalQuoteFieldsInFeishu(pool, config, id)
  release.resolve()
  assert.match((await first).message, /quote_changed_during_sync/)
  await second
  assert.deepEqual(writes, ['旧描述', '新描述'])
  assert.equal(remote.产品描述, '新描述')

  // A normal bound callback starts while another holder has not yet delivered a newer local save.
  const blocker = await pool.connect()
  await blocker.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [recordId])
  const inbound = syncQuoteFromFeishu(pool, config, recordId, '101')
  try {
    for (let i = 0; i < 100; i++) {
      const waiting = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event='advisory'`, [schema])
      if (waiting.rowCount) break
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    remote = { ...remote, 产品描述: '锁等待期间已送达的新资料', 本地版本: 3 }
    await pool.query(`UPDATE quotes SET version=3,payload=jsonb_set(payload,'{fields,产品描述}','"锁等待期间已送达的新资料"'),sync_status='synced' WHERE id=$1`, [id])
  } finally {
    await blocker.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [recordId]); blocker.release()
  }
  await inbound
  assert.equal((await pool.query('SELECT payload FROM quotes WHERE id=$1', [id])).rows[0].payload.fields.产品描述, remote.产品描述)

  await pool.query(`INSERT INTO outbox_messages(topic,aggregate_type,aggregate_id,payload) VALUES('feishu.quote.product.update','quote',$1,'{}')`, [id])
  await pool.query(`UPDATE quotes SET sync_status='pending' WHERE id=$1`, [id])
  await updateLocalQuoteStatusInFeishu(pool, config, id)
  assert.equal((await pool.query('SELECT sync_status FROM quotes WHERE id=$1', [id])).rows[0].sync_status, 'pending')
  const productOutbox = (await pool.query("SELECT id FROM outbox_messages WHERE topic='feishu.quote.product.update'")).rows[0].id
  await updateLocalQuoteFieldsInFeishu(pool, config, id, { outboxId: productOutbox })
  assert.equal((await pool.query('SELECT status FROM outbox_messages WHERE id=$1', [productOutbox])).rows[0].status, 'completed')
  assert.equal((await pool.query('SELECT sync_status FROM quotes WHERE id=$1', [id])).rows[0].sync_status, 'synced')
  const statusOutbox = (await pool.query(`INSERT INTO outbox_messages(topic,aggregate_type,aggregate_id,payload)
    VALUES('quote.status.changed','quote',$1,'{}') RETURNING id`, [id])).rows[0].id
  await pool.query("UPDATE quotes SET sync_status='pending' WHERE id=$1", [id])
  await updateLocalQuoteStatusInFeishu(pool, config, id, { outboxId: statusOutbox })
  assert.equal((await pool.query('SELECT status FROM outbox_messages WHERE id=$1', [statusOutbox])).rows[0].status, 'completed')
  assert.equal((await pool.query('SELECT sync_status FROM quotes WHERE id=$1', [id])).rows[0].sync_status, 'synced')
})
