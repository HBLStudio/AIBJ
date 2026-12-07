import assert from 'node:assert/strict'
import test from 'node:test'
import { applyProductionContractExportStatus, setProductionWorkflowStatusByRecordId } from './production-order-updates.js'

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

test('labor status writeback cannot reopen pending or finalized void or closed orders', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  await setProductionWorkflowStatusByRecordId({ query: async (sql, params) => {
    queries.push({ sql, params }); return { rows: [] }
  } }, 'order-void', '待合同下单')
  assert.match(queries[0].sql, /NOT IN \('待确认作废', '已作废', '已结单'\)/)
  assert.match(queries[0].sql, /COALESCE\(void_status, ''\) <> '作废'/)
})
