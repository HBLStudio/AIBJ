import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureLocalLaborRecord } from './local-labor-record.js'

for (const creationRole of ['design_dev', 'quoter']) {
  test(creationRole + ' reentry preserves edited labor data including cleared and zero values', async () => {
    const saved = { 工费: 10, 克重: '', 倒模重量: 0, 包装图: [{ asset_id: 'edited-package' }], 业务备注: '已修改说明' }
    const queries: Array<{ sql: string; params?: unknown[] }> = []
    await ensureLocalLaborRecord({
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('SELECT pq.id')) return { rows: [{
          id: 'quote', labor_id: 'labor', contract_status: '未下发',
          quote_payload: { fields: { ...saved, 工费: 8 } }, labor_snapshot: { fields: saved },
        }] }
        return { rows: [] }
      },
    }, {
      order: {
        id: 'production', sku: 'SKU', orderType: '样品', handlerUnionId: null, salespersonUnionId: null,
        payload: { creationRole, workflowEntry: 'labor', confirmedLaborFee: 6, gramWeight: 1.2,
          castingWeight: 2.3, packagingImages: [{ asset_id: 'initial-package' }], remark: '初始备注' },
      },
      supplierName: '供应商', quoterUnionId: 'union-quoter', purchaserUnionId: null,
      purchaserName: null, needLaborConfirmation: true,
    })
    const quote = queries.find((entry) => entry.sql.includes('UPDATE production_quotes'))
    const labor = queries.find((entry) => entry.sql.includes('UPDATE labor_fee_confirmations'))
    const contract = queries.find((entry) => entry.sql.includes('INSERT INTO supplier_contracts'))
    const outputs = [JSON.parse(String(quote?.params?.[4])), JSON.parse(String(labor?.params?.[1])).fields,
      JSON.parse(String(contract?.params?.[2])).fields] as Array<Record<string, unknown>>
    for (const fields of outputs) {
      for (const [key, value] of Object.entries(saved)) assert.deepEqual(fields[key], value, key)
    }
  })
}
