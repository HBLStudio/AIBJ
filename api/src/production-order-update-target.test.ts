import assert from 'node:assert/strict'
import test from 'node:test'
import { enqueueProductionOrderFieldUpdate } from './production-order-updates.js'

const localId = 'f61f0007-e793-436b-8c19-16220adbacac'
const fields = { 采购下单完成的时间: 1_726_000_000_000 }

async function runUpdate(recordId: string, rows: Array<{ id: string; feishu_record_id: string | null; deleted_at?: string | null }>) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  await enqueueProductionOrderFieldUpdate({ query: async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('FROM production_orders')) return { rows }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-target-test' }] }
    return { rows: [] }
  } }, { recordId, fields })
  return queries
}

for (const recordId of [localId, 'rec-deleted-production']) {
  test('deleted production target is not written or queued: ' + recordId, async () => {
    const queries = await runUpdate(recordId, [{ id: localId, feishu_record_id: 'rec-deleted-production', deleted_at: '2026-10-24T11:25:41Z' }])
    assert.equal(queries.length, 1)
    assert.match(queries[0].sql, /deleted_at/)
    assert.doesNotMatch(queries[0].sql, /AND deleted_at IS NULL/)
  })
}

test('missing internal UUID never falls back to a Feishu record ID', async () => {
  assert.equal((await runUpdate(localId, [])).length, 1)
})

test('live local UUID resolves its real Feishu target before enqueue', async () => {
  const queries = await runUpdate(localId, [{ id: localId, feishu_record_id: 'rec-live-production', deleted_at: null }])
  const job = queries.find(q => q.sql.includes('INSERT INTO jobs'))
  assert.equal((job?.params?.[0] as { recordId: string }).recordId, 'rec-live-production')
  assert.ok(queries.some(q => q.sql.includes('UPDATE production_orders')))
})

test('live local-only production updates locally without external jobs', async () => {
  const queries = await runUpdate(localId, [{ id: localId, feishu_record_id: null, deleted_at: null }])
  assert.ok(queries.some(q => q.sql.includes('UPDATE production_orders')))
  assert.equal(queries.some(q => q.sql.includes('INSERT INTO')), false)
})

test('legacy Feishu-only target retains remote update fallback', async () => {
  const queries = await runUpdate('rec-only-feishu', [])
  const job = queries.find(q => q.sql.includes('INSERT INTO jobs'))
  assert.equal((job?.params?.[0] as { recordId: string }).recordId, 'rec-only-feishu')
})
