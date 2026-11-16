import assert from 'node:assert/strict'
import { isTestRecord } from '../shared/test-records.js'

export type RepairJsonRow = Record<string, unknown>
export type ApprovedContractRepairRow = {
  businessId: string
  labor: RepairJsonRow
  production: RepairJsonRow
  contracts: RepairJsonRow[]
  purchaser: RepairJsonRow | null
  quoter: RepairJsonRow | null
}

export const approvedContractRepairTargets = [
  { businessId: 'GF202610210142', sku: 'GHR1378-P-7.5', quantity: 30, price: 12, legacyId: 'reczz28Q03LOsNQo' },
  { businessId: 'GF202610210143', sku: 'GHR1378-P-8', quantity: 15, price: 12, legacyId: 'reczz28Q03JB96F0' },
  { businessId: 'GF202610210144', sku: 'GHR1378-P-9', quantity: 15, price: 12, legacyId: 'reczz28Q03QVzr5c' },
  { businessId: 'GF202610210145', sku: 'GHR1379-P-7.5', quantity: 30, price: 21.5, legacyId: 'reczz28Q03QW5EWQ' },
  { businessId: 'GF202610210146', sku: 'GHR1379-P-8', quantity: 15, price: 21.5, legacyId: 'reczz28Q03O7EAxa' },
  { businessId: 'GF202610210147', sku: 'GHR1379-P-9', quantity: 15, price: 21.5, legacyId: 'reczz28Q03QWBTVf' },
] as const

export const approvedContractRepairPeople = {
  purchaser: 'on_f3aa0b6168b623f5c5b3667d2915a4dc',
  quoter: 'on_745a54dff7e9e1a4cbcaf4716e41586a',
} as const

export function assertApprovedContractRepairTargets(rows: ApprovedContractRepairRow[]) {
  assert.equal(rows.length, approvedContractRepairTargets.length, '固定维护范围必须恰好六条')
  assert.deepEqual(rows.map(row => row.businessId).sort(), approvedContractRepairTargets.map(row => row.businessId))
  for (const target of approvedContractRepairTargets) {
    const row = rows.find(item => item.businessId === target.businessId)!
    const { labor, production } = row
    const payload = production.payload as { source?: RepairJsonRow; fields?: RepairJsonRow }
    assert.equal(production.id, labor.production_quote_id, '工费与来源关联已变化')
    assert.equal(labor.legacy_labor_id, target.legacyId, '旧工费来源已变化')
    assert.equal(payload.source?.origin, 'legacy_labor_import', '非旧系统导入来源')
    assert.equal(payload.source?.legacy_record_id, target.legacyId, '历史保存来源已变化')
    assert.equal(payload.fields?.SKU, target.sku, 'SKU已变化')
    assert.deepEqual(payload.fields?.数量, [target.quantity], '下单数量已变化')
    assert.equal(labor.deleted_at, null)
    assert.equal(production.deleted_at, null)
    assert.equal(labor.status, '审核通过')
    assert.equal(production.labor_status, '审核通过')
    assert.equal(production.contract_status, '未下发')
    assert.equal(labor.final_price == null ? null : Number(labor.final_price), target.price, '确认价格已变化')
    assert.equal(labor.final_plate_fee, null, '最终版费已变化')
    assert.ok(!production.feishu_record_id, '存在外部写入目标')
    assert.equal(production.supplier_name, '自营黄铜')
    assert.equal(production.purchaser_union_id, approvedContractRepairPeople.purchaser)
    assert.equal(production.effective_quoter_union_id, approvedContractRepairPeople.quoter)
    assert.equal(row.purchaser?.feishu_union_id, approvedContractRepairPeople.purchaser)
    assert.equal(row.quoter?.feishu_union_id, approvedContractRepairPeople.quoter)
    assert.equal(row.purchaser?.is_active, true)
    assert.equal(row.quoter?.is_active, true)
    assert.equal(row.contracts.length, 0, '已有合同或已删除合同，禁止重新创建')
    assert.ok(!Object.hasOwn(payload, 'contractWorkspaceDeletion'), '合同已明确清理')
    assert.equal(isTestRecord(production), false, '正式范围已变化')
  }
}
