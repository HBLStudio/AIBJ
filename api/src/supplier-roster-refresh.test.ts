import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { enqueueSupplierRosterQuoteRefresh } from './supplier-roster-refresh.js'

test('refreshes both names after rename with delayed, idempotent source-scoped jobs', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const db = { query: async (sql: string, params?: unknown[]) => { queries.push({ sql, params }) } }
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'base', FEISHU_NEW_QUOTE_TABLE_ID: 'table' })
  await enqueueSupplierRosterQuoteRefresh(db, config, { recordId: 'rec-roster', revision: 5, supplierNames: [' 旧名 ', '新名', '新名', ''] })
  assert.equal(queries.length, 2)
  for (const [index, query] of queries.entries()) {
    assert.deepEqual(query.params?.slice(0, 3), ['base', 'table', ['旧名', '新名']])
    assert.equal(query.params?.[4], index === 0 ? 120_000 : 600_000)
    assert.match(query.sql, /pq.source_base_token = \$1 AND pq.source_table_id = \$2/)
    assert.match(query.sql, /pq.deleted_at IS NULL/)
    assert.match(query.sql, /ON CONFLICT.*idempotency_key/)
    assert.doesNotMatch(query.sql, /'revision'|'eventId'|'added'/)
  }
  assert.notEqual(queries[0]?.params?.[3], queries[1]?.params?.[3])
})

test('does not fan out unknown suppliers or unconfigured source tables', async () => {
  const db = { query: async () => { throw new Error('must_not_enqueue') } }
  await enqueueSupplierRosterQuoteRefresh(db, loadConfig({ NODE_ENV: 'test' }), { recordId: 'rec', revision: 1, supplierNames: ['甲'] })
  await enqueueSupplierRosterQuoteRefresh(db, loadConfig({ NODE_ENV: 'test', FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'b', FEISHU_NEW_QUOTE_TABLE_ID: 't' }), { recordId: 'rec', revision: 1, supplierNames: [''] })
})
