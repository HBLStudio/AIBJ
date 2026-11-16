import assert from 'node:assert/strict'
import test from 'node:test'
import { approvedContractRepairPeople, approvedContractRepairTargets, assertApprovedContractRepairTargets, type ApprovedContractRepairRow } from './approved-labor-contract-repair.js'

function fixtures(): ApprovedContractRepairRow[] {
  return approvedContractRepairTargets.map((target, index) => ({
    businessId: target.businessId,
    labor: { id: `labor-${index}`, production_quote_id: `source-${index}`, legacy_labor_id: target.legacyId,
      status: '审核通过', deleted_at: null, final_price: String(target.price), final_plate_fee: null },
    production: { id: `source-${index}`, deleted_at: null, labor_status: '审核通过', contract_status: '未下发',
      feishu_record_id: '', supplier_name: '自营黄铜', purchaser_union_id: approvedContractRepairPeople.purchaser, effective_quoter_union_id: approvedContractRepairPeople.quoter,
      payload: { source: { origin: 'legacy_labor_import', legacy_record_id: target.legacyId },
        fields: { SKU: target.sku, 数量: [target.quantity] } } },
    contracts: [],
    purchaser: { id: 'buyer-id', feishu_union_id: approvedContractRepairPeople.purchaser, name: '耿春兰', is_active: true },
    quoter: { id: 'quoter-id', feishu_union_id: approvedContractRepairPeople.quoter, name: '黎有妹', is_active: true },
  }))
}

test('fixed repair accepts exactly the six identified records and keeps blank plate fees', () => {
  const rows = fixtures()
  const before = structuredClone(rows)
  assert.doesNotThrow(() => assertApprovedContractRepairTargets(rows))
  assert.deepEqual(rows, before)
})

test('fixed repair refuses widened, missing or duplicate scope', () => {
  const rows = fixtures()
  for (const invalid of [rows.slice(1), [...rows, rows[0]!], [...rows.slice(0, 5), rows[0]!]]) {
    assert.throws(() => assertApprovedContractRepairTargets(invalid))
  }
})

test('fixed repair refuses changed source, quantity, price, assignee or approval', () => {
  const mutations: Array<(row: ApprovedContractRepairRow) => void> = [
    row => { row.labor.legacy_labor_id = 'another-old-record' },
    row => { row.production.id = 'another-source' },
    row => { row.labor.status = '老板审核' },
    row => { row.production.labor_status = '老板审核' },
    row => { row.production.contract_status = '已下发' },
    row => { row.labor.final_price = null },
    row => { row.labor.final_price = 0 },
    row => { row.labor.final_plate_fee = 0 },
    row => { row.production.purchaser_union_id = 'someone-else' },
    row => { row.production.effective_quoter_union_id = 'someone-else' },
    row => { row.purchaser = null },
    row => { row.purchaser!.is_active = false },
    row => { row.production.deleted_at = '2026-11-16' },
    row => { row.labor.deleted_at = '2026-11-16' },
    row => { (row.production.payload as { fields: Record<string, unknown> }).fields.SKU = 'changed' },
    row => { (row.production.payload as { fields: Record<string, unknown> }).fields.数量 = [99] },
  ]
  for (const mutate of mutations) {
    const rows = fixtures()
    mutate(rows[0]!)
    assert.throws(() => assertApprovedContractRepairTargets(rows))
  }
})

test('fixed repair refuses test scope, cleared contracts and any existing contract history', () => {
  for (const mutate of [
    (row: ApprovedContractRepairRow) => { row.contracts = [{ id: 'existing', deleted_at: null }] },
    (row: ApprovedContractRepairRow) => { row.contracts = [{ id: 'deleted', deleted_at: '2026-11-13' }] },
    (row: ApprovedContractRepairRow) => { (row.production.payload as Record<string, unknown>).contractWorkspaceDeletion = {} },
    (row: ApprovedContractRepairRow) => { (row.production.payload as Record<string, unknown>).testRecordOwnerUnionId = 'on_e9362053db85b48d80c567124032c039' },
  ]) {
    const rows = fixtures()
    mutate(rows[0]!)
    assert.throws(() => assertApprovedContractRepairTargets(rows))
  }
})
