import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'
import { Client, Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { applyQuoteRecordFromFeishu } from '../src/quote-store-inbound-sync.js'

export async function createQuoteCreationFixture(t: TestContext, connectionString: string) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  const target = new URL(connectionString)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && /test/i.test(target.pathname))
  const schema = `quote_creation_${randomUUID().replaceAll('-', '')}`
  const admin = new Client({ connectionString })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  const pool = new Pool({ connectionString, max: 6, application_name: schema, options: `-c search_path=${schema} -c statement_timeout=10000` })
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'aibj-quote-link-'))
  const config = loadConfig({
    NODE_ENV: 'test', BUSINESS_DATA_DIR: dataDir,
    FEISHU_APP_ID: 'quote-link-test', FEISHU_APP_SECRET: 'test-only',
    FEISHU_QUOTE_BASE_TOKEN: 'test-base', FEISHU_QUOTE_TABLE_ID: 'test-table',
  })
  const originalFetch = globalThis.fetch
  t.after(async () => {
    globalThis.fetch = originalFetch
    await pool.end()
    await admin.query(`DROP SCHEMA ${schema} CASCADE`)
    await admin.end()
    await rm(dataDir, { recursive: true, force: true })
  })
  // Every PostgreSQL fixture copies the actual migrated definitions, not guessed columns.
  for (const table of ['quotes', 'users', 'audit_logs', 'quote_snapshots', 'feishu_record_links',
    'quote_quoter_access', 'file_assets', 'outbox_messages', 'jobs', 'business_record_ids']) {
    await pool.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`)
  }

  const remote = new Map<string, Record<string, unknown>>()
  let creates = 0
  let beforeBinding: ((recordId: string) => Promise<void>) | null = null
  let onCreate: ((recordId: string) => void) | null = null
  let failFinalize = false
  let uploads = 0
  let beforeRemoteWrite: (() => Promise<void>) | null = null
  let beforeRemoteRead: (() => Promise<void>) | null = null
  const remoteWrites: Array<{ id: string; fields: Record<string, unknown>; bound: boolean }> = []
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.includes('/auth/v3/tenant_access_token/internal')) return Response.json({ tenant_access_token: 'test-token', expire: 3600 })
    if (url.pathname.endsWith('/medias/upload_all')) return Response.json({ code: 0, data: { file_token: `test-image-${++uploads}` } })
    assert.equal(url.searchParams.get('user_id_type'), 'union_id')
    if (url.pathname.endsWith('/records/batch_get')) {
      const ids = JSON.parse(String(init?.body)).record_ids as string[]
      const records = ids.map(record_id => ({ record_id, fields: structuredClone(remote.get(record_id)) }))
      if (beforeRemoteRead) await beforeRemoteRead()
      return Response.json({ code: 0, data: { records } })
    }
    if (url.pathname.endsWith('/records/search')) {
      const body = JSON.parse(String(init?.body))
      const localId = body.filter.conditions[0].value[0]
      const records = [...remote].filter(([, fields]) => fields.报价ID === localId)
        .map(([record_id, fields]) => ({ record_id, fields: structuredClone(fields) }))
      return Response.json({ code: 0, data: { items: records, has_more: false } })
    }
    if (url.pathname.endsWith('/records') && init?.method === 'POST') {
      const recordId = `rec-test-${++creates}`
      remote.set(recordId, JSON.parse(String(init.body)).fields)
      onCreate?.(recordId)
      if (beforeBinding) await beforeBinding(recordId)
      return Response.json({ code: 0, data: { record: { record_id: recordId } } })
    }
    const recordId = url.pathname.split('/').at(-1)!
    if (remote.has(recordId) && init?.method === 'PUT') {
      const fields = JSON.parse(String(init.body)).fields
      const bound = Boolean((await pool.query('SELECT 1 FROM quotes WHERE feishu_record_id=$1', [recordId])).rowCount)
      remoteWrites.push({ id: recordId, fields, bound })
      if (failFinalize && fields.报价ID === recordId) {
        failFinalize = false
        throw new Error('simulated_finalize_failure')
      }
      if (beforeRemoteWrite) await beforeRemoteWrite()
      Object.assign(remote.get(recordId)!, fields)
      return Response.json({ code: 0, data: { record: { record_id: recordId } } })
    }
    throw new Error(`unexpected_test_fetch:${init?.method}:${url.pathname}`)
  }) as typeof fetch

  async function seed(overrides: Record<string, unknown> = {}) {
    const id = randomUUID()
    const fields = { 产品描述: '客户寄样耳钉', 材质: '铜', 款式: '耳钉', 客户名称: '测试客户',
      产品图片: [], CAD图: [], 业务状态: '业务确认', 触发识别: false, ...overrides }
    await pool.query("INSERT INTO quotes(id,payload,status) VALUES($1,$2,'business_confirmation')", [id, { fields }])
    await pool.query(`INSERT INTO outbox_messages(aggregate_id,aggregate_type,topic,payload) VALUES($1,'quote','feishu.quote.create',$2)`, [id, { quoteId: id }])
    return { id, fields }
  }
  const inbound = (recordId: string) => applyQuoteRecordFromFeishu(pool, config, { record_id: recordId, fields: structuredClone(remote.get(recordId)!) })
  async function assertOne(id: string, recordId: string) {
    const rows = (await pool.query('SELECT id,feishu_record_id FROM quotes')).rows
    assert.deepEqual(rows, [{ id, feishu_record_id: recordId }])
    assert.equal(remote.size, 1)
    assert.equal((await pool.query('SELECT entity_id FROM feishu_record_links WHERE record_id=$1', [recordId])).rows[0]?.entity_id, id)
  }
  async function reset() {
    await pool.query('TRUNCATE quotes,quote_snapshots,feishu_record_links,outbox_messages,jobs,audit_logs,users,quote_quoter_access,file_assets')
    remote.clear()
    remoteWrites.length = 0
    creates = 0
    beforeBinding = null
    onCreate = null
    failFinalize = false
    uploads = 0
    beforeRemoteWrite = null
    beforeRemoteRead = null
  }

  return {
    admin, pool, dataDir, config, schema, remote, remoteWrites, seed, inbound, assertOne, reset,
    get creates() { return creates },
    get uploads() { return uploads },
    set beforeBinding(value: ((recordId: string) => Promise<void>) | null) { beforeBinding = value },
    set onCreate(value: ((recordId: string) => void) | null) { onCreate = value },
    set failFinalize(value: boolean) { failFinalize = value },
    set beforeRemoteWrite(value: (() => Promise<void>) | null) { beforeRemoteWrite = value },
    set beforeRemoteRead(value: (() => Promise<void>) | null) { beforeRemoteRead = value },
  }
}
