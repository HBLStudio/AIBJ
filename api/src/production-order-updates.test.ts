import assert from 'node:assert/strict'
import test from 'node:test'
import { applyProductionContractExportStatus } from './production-order-updates.js'

test('contract export keeps both sample and bulk orders active through product follow-up', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  await applyProductionContractExportStatus({
    query: async (sql, params) => {
      queries.push({ sql, params })
      return { rows: [] }
    },
  }, 'rec-production')

  assert.equal(queries.length, 1)
  assert.match(queries[0].sql, /order_type IN \('样品', '大货'\)/)
  assert.match(queries[0].sql, /THEN '待提交样品图'/)
  assert.equal(queries[0].params?.[0], 'rec-production')
})
