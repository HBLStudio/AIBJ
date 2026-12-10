import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { contractStatusAfterFinalAmountChange, laborFieldsSaveAllowed } from '../../shared/labor-actions.js'
import { diffLaborFinalAmountChanges } from './contract-change-list.js'
import { toContractExportRecord, toPurchaseExportRecord } from './contract-export-mapping.js'
import { createSupplierContractWorkbook, resolveContractTemplatePath } from './contract-export-workbook.js'
import { parseLaborConfirmationAmounts, splitLaborSaveFields } from './labor-money.js'
import { mapContractList, mapLaborDetail, mapLaborList } from './labor-workspace-map.js'
import { createPurchaseWorkbook, resolvePurchaseTemplatePath } from './purchase-export-workbook.js'
import { buildCollaborationContractSnapshot } from './supplier-collaboration-snapshot.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

function baseRow(overrides: Partial<LaborQueryRow> = {}): LaborQueryRow {
  return {
    id: 'labor-sample-1',
    production_quote_id: 'pq-sample-1',
    business_id: 'GF202612090001',
    feishu_record_id: 'rec-sample-1',
    production_record_id: 'po-sample-1',
    supplier_name: '供应商甲',
    labor_type: '原始工费',
    labor_status: '审核通过',
    contract_status: '未下发',
    quoter_union_id: 'on-quoter',
    quoter_name: '报价甲',
    purchaser_union_id: 'on-purchaser',
    purchaser_name: '采购甲',
    final_amount: 10,
    final_price: '12.500',
    final_plate_fee: '30.00',
    sample_fee: null,
    sync_status: 'synced',
    created_at: '2026-12-09T01:00:00.000Z',
    updated_at: '2026-12-09T02:00:00.000Z',
    fields: {
      SKU: 'SKU-SAMPLE-01',
      材质: 'S925银',
      款式: '戒指',
      下单数量: '10',
      订单类型: '样品',
      生产要求: '打样确认',
    },
    ...overrides,
  }
}

test('sample fee numeric parsing and role permissions work for quoter and boss only in editable stages', () => {
  const split = splitLaborSaveFields({ 样品费: '120.5', 最终价格: '10' })
  assert.deepEqual(split.localConfirmationFields, { 样品费: '120.5', 最终价格: '10' })
  assert.deepEqual(parseLaborConfirmationAmounts({ 样品费: '120.5' }), { ok: true, sampleFee: 120.5 })
  assert.deepEqual(parseLaborConfirmationAmounts({ 样品费: 0 }), { ok: true, sampleFee: 0 })
  assert.deepEqual(parseLaborConfirmationAmounts({ 样品费: '' }), { ok: true, sampleFee: null })
  assert.deepEqual(parseLaborConfirmationAmounts({ 样品费: '-1' }), { ok: false, error: 'labor_sample_fee_invalid' })
  assert.deepEqual(parseLaborConfirmationAmounts({ 样品费: 'abc' }), { ok: false, error: 'labor_sample_fee_invalid' })

  const assigned = { actorUnionId: 'on-quoter', assignedQuoterUnionId: 'on-quoter' }
  assert.equal(laborFieldsSaveAllowed(['quoter'], '报价处理', ['样品费'], assigned), true)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '退回报价', ['样品费'], assigned), true)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '老板审核', ['样品费'], assigned), false)
  assert.equal(laborFieldsSaveAllowed(['boss'], '老板审核', ['样品费']), true)
  assert.equal(laborFieldsSaveAllowed(['boss'], '报价处理', ['样品费']), false)
  assert.equal(laborFieldsSaveAllowed(['purchaser'], '审核通过', ['样品费']), false)

  assert.equal(
    contractStatusAfterFinalAmountChange('已下发', { finalPrice: '10', finalPlateFee: '20', sampleFee: null }, { finalPrice: '10', finalPlateFee: '20', sampleFee: '50' }),
    '已变更',
  )
  assert.equal(
    contractStatusAfterFinalAmountChange('已下发', { finalPrice: '10', finalPlateFee: '20', sampleFee: '50' }, { finalPrice: '10', finalPlateFee: '20', sampleFee: '50.00' }),
    '已下发',
  )
  assert.deepEqual(
    diffLaborFinalAmountChanges({ sampleFee: null }, { sampleFee: '88' }),
    [{ fieldKey: 'sampleFee', fieldLabel: '样品费', beforeText: '未填写', afterText: '¥88', sensitiveForSales: true }],
  )
})

test('mapping and all four contract export templates output 样品费 and leave historical missing values blank', async () => {
  const withFee = baseRow({ sample_fee: '68.50' })
  const withoutFee = baseRow({ id: 'labor-sample-2', sample_fee: null, fields: { SKU: 'SKU-SAMPLE-02', 材质: '铜', 订单类型: '大货', 下单数量: '5', 生产要求: '无样品费' } })
  const zeroFee = baseRow({ id: 'labor-sample-3', sample_fee: '0.00', fields: { SKU: 'SKU-SAMPLE-03', 材质: 'S925银', 订单类型: '样品', 下单数量: '1', 生产要求: '免费打样' } })

  assert.equal(mapLaborList(withFee).sampleFee, 68.5)
  assert.equal(mapContractList(withFee).sampleFee, 68.5)
  assert.equal(mapLaborDetail(withFee).sampleFee, '68.50')
  assert.equal(mapLaborList(withoutFee).sampleFee, null)
  assert.equal(mapLaborDetail(withoutFee).sampleFee, null)
  assert.equal(mapLaborList(zeroFee).sampleFee, 0)

  const supplierWorkbookResult = await createSupplierContractWorkbook(
    [toContractExportRecord(withFee), toContractExportRecord(withoutFee), toContractExportRecord(zeroFee)],
    { templatePath: resolveContractTemplatePath(), loadImage: async () => null },
  )
  const supplierWb = new ExcelJS.Workbook()
  await supplierWb.xlsx.load(supplierWorkbookResult.buffer as never)
  const silverSheet = supplierWb.getWorksheet('供应商甲-银')!
  assert.equal(silverSheet.getCell('L3').value, '样品费')
  assert.equal(silverSheet.getCell('M3').value, '版费')
  assert.equal(silverSheet.getCell('L4').value, 68.5)
  assert.equal(silverSheet.getCell('L5').value, 0)
  const nonSilverSheet = supplierWb.getWorksheet('供应商甲-非银')!
  assert.equal(nonSilverSheet.getCell('L3').value, '样品费')
  assert.equal(nonSilverSheet.getCell('M3').value, '版费')
  assert.equal(nonSilverSheet.getCell('L4').value, '')

  const accessoryRow = baseRow({ skip_labor_confirmation: true, supplier_name: '易发配件', sample_fee: '25.00' })
  const accessoryEmptyRow = baseRow({ skip_labor_confirmation: true, supplier_name: '易发配件', sample_fee: null, fields: { SKU: 'SKU-YF-02', 材质: 'S925银', 下单数量: '2', 生产要求: '配件无样品费' } })
  const goldRow = baseRow({ skip_labor_confirmation: true, supplier_name: '金饰厂', sample_fee: '150.00', fields: { SKU: 'SKU-AU-01', 材质: '18K', 下单数量: '3', 生产要求: '金货样品' } })
  const goldEmptyRow = baseRow({ skip_labor_confirmation: true, supplier_name: '金饰厂', sample_fee: null, fields: { SKU: 'SKU-AU-02', 材质: '18K', 下单数量: '3', 生产要求: '金货无样品费' } })

  const purchaseWorkbookResult = await createPurchaseWorkbook(
    [
      toPurchaseExportRecord(accessoryRow),
      toPurchaseExportRecord(accessoryEmptyRow),
      toPurchaseExportRecord(goldRow),
      toPurchaseExportRecord(goldEmptyRow),
    ],
    { templatePath: resolvePurchaseTemplatePath(), loadImage: async () => null },
  )
  const purchaseWb = new ExcelJS.Workbook()
  await purchaseWb.xlsx.load(purchaseWorkbookResult.buffer as never)
  const accessorySheet = purchaseWb.getWorksheet('易发配件')!
  assert.equal(accessorySheet.getCell('H3').value, '工费')
  assert.equal(accessorySheet.getCell('I3').value, '样品费')
  assert.equal(accessorySheet.getCell('I4').value, 25)
  assert.equal(accessorySheet.getCell('I5').value, '')
  const goldSheet = purchaseWb.getWorksheet('金货')!
  assert.equal(goldSheet.getCell('K2').value, '工费')
  assert.equal(goldSheet.getCell('L2').value, '样品费')
  assert.equal(goldSheet.getCell('L3').value, 150)
  assert.equal(goldSheet.getCell('L4').value, '')

  const silverSnap = buildCollaborationContractSnapshot({ row: withFee })
  assert.deepEqual(silverSnap.样品费, { 状态: '有值', 值: '68.5' })
  const emptySnap = buildCollaborationContractSnapshot({ row: withoutFee })
  assert.deepEqual(emptySnap.样品费, { 状态: '未填写' })
  const accessorySnap = buildCollaborationContractSnapshot({ row: accessoryRow })
  assert.deepEqual(accessorySnap.样品费, { 状态: '有值', 值: '25' })
  const goldSnap = buildCollaborationContractSnapshot({ row: goldRow })
  assert.deepEqual(goldSnap.样品费, { 状态: '有值', 值: '150' })
})
