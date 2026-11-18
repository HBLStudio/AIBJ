import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { updateLocalQuoteFieldsInFeishu, updateLocalQuoteStatusInFeishu } from './quote-store-outbound.js'
import { syncQuoteFromFeishu } from './quote-store-inbound-sync.js'

const config = () => loadConfig({
  NODE_ENV: 'test', FEISHU_APP_ID: 'sync-reliability', FEISHU_APP_SECRET: 'synthetic',
  FEISHU_QUOTE_BASE_TOKEN: 'synthetic-base', FEISHU_QUOTE_TABLE_ID: 'synthetic-table',
})
const result = (rows: unknown[] = []) => ({ rows, rowCount: rows.length })
function gate() {
  let resolve = () => {}
  const promise = new Promise<void>(done => { resolve = done })
  return { resolve, promise }
}
function fixture() {
  let row = { feishu_record_id: 'recReliability', version: 1, status: 'business_confirmation',
    payload: { fields: { 产品描述: '旧描述', 产品图片: [], 材质: 'S925', 款式: '项链' } } }
  let status = 'pending'
  let tail = Promise.resolve()
  let pending = false
  const locks: string[] = []
  const pool = {
    query: async () => result([structuredClone(row)]),
    connect: async () => {
      let unlock = () => {}
      return {
        query: async (sql: string, values?: unknown[]) => {
          if (sql.includes('pg_advisory_unlock')) { unlock(); return result() }
          if (sql.includes('pg_advisory_lock')) {
            const previous = tail
            tail = new Promise<void>(resolve => { unlock = resolve })
            await previous
            locks.push(String(values?.[0]))
            return result()
          }
          if (sql.includes('SELECT') && sql.includes('FROM quotes')) return result([structuredClone(row)])
          if (sql.includes('AS pending')) return result([{ pending }])
          if (sql.includes('UPDATE quotes SET payload')) {
            row.payload = values?.[1] as typeof row.payload
            status = values?.[2] === false ? 'pending' : 'synced'
          }
          if (sql.includes("SET sync_status = 'synced'")) status = 'synced'
          return result()
        },
        release() {},
      }
    },
  }
  return { pool, locks, row: () => row, status: () => status,
    edit() { row = { ...row, version: row.version + 1, payload: { fields: { ...row.payload.fields, 产品描述: '新描述' } } }; status = 'pending' },
    pending() { pending = true } }
}

for (const kind of ['product', 'status'] as const) {
  test(`${kind} delivery reads inside the shared record lock and retries a changed version`, async t => {
    const f = fixture()
    const writes: unknown[] = []
    t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
      if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
      assert.deepEqual(f.locks, ['recReliability'])
      writes.push(JSON.parse(String(init?.body)).fields)
      f.edit()
      return Response.json({ code: 0, data: {} })
    })
    const send = kind === 'product' ? updateLocalQuoteFieldsInFeishu : updateLocalQuoteStatusInFeishu
    await assert.rejects(send(f.pool as never, config(), 'quote-id'), /quote_changed_during_sync/)
    assert.equal(f.status(), 'pending')
    assert.equal(f.row().payload.fields.产品描述, '新描述')
    assert.equal(writes.length, 1)
  })
}

test('parallel product deliveries send the latest value after the first holder releases', async t => {
  const f = fixture(), cfg = config()
  const started = gate(), release = gate()
  const writes: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
    const fields = JSON.parse(String(init?.body)).fields
    if (!writes.length) { writes.push(fields.产品描述); started.resolve(); await release.promise }
    else writes.push(fields.产品描述)
    return Response.json({ code: 0, data: {} })
  })
  const first = updateLocalQuoteFieldsInFeishu(f.pool as never, cfg, 'quote-id').catch(e => e)
  await started.promise
  f.edit()
  const second = updateLocalQuoteFieldsInFeishu(f.pool as never, cfg, 'quote-id')
  release.resolve()
  assert.match((await first).message, /quote_changed_during_sync/)
  await second
  assert.deepEqual(writes, ['旧描述', '新描述'])
  assert.equal(f.status(), 'synced')
})

test('a status delivery keeps pending product work protected', async t => {
  const f = fixture()
  f.pending()
  t.mock.method(globalThis, 'fetch', async (input: unknown) =>
    Response.json(String(input).includes('/auth/') ? { tenant_access_token: 'synthetic' } : { code: 0, data: {} }))
  await updateLocalQuoteStatusInFeishu(f.pool as never, config(), 'quote-id')
  assert.equal(f.status(), 'pending')
})

test('a normal bound inbound record is read only after its record lock is acquired', async t => {
  let locked = false, readLocked = false
  const client = { query: async (sql: string) => {
    if (sql.includes('pg_advisory_unlock')) locked = false
    else if (sql.includes('pg_advisory_lock')) locked = true
    else if (sql.includes('SELECT q.id')) throw new Error('stop_after_read')
    return result()
  }, release() {} }
  t.mock.method(globalThis, 'fetch', async (input: unknown) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
    readLocked = locked
    return Response.json({ code: 0, data: { records: [{ record_id: 'recReliability', fields: { 报价ID: 'recReliability' } }] } })
  })
  await assert.rejects(syncQuoteFromFeishu({ connect: async () => client } as never, config(), 'recReliability'), /stop_after_read/)
  assert.equal(readLocked, true)
})
