import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { toContractExportRecord, toPurchaseExportRecord } from './contract-export-mapping.js'
import { mapContractList, mapLaborDetail, mapLaborList } from './labor-workspace-map.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { createSupplierContractWorkbook } from './contract-export-workbook.js'
import { createPurchaseWorkbook } from './purchase-export-workbook.js'
import { supplierExportHeaderColumns } from './contract-export-template.js'

function row(fields: Record<string, unknown>): LaborQueryRow {
  return {
    id: 'quantity-contract', production_quote_id: 'quantity-source', feishu_record_id: null,
    supplier_name: '数量回归供应商', labor_status: '审核通过', contract_status: '已下发',
    fields: { SKU: 'QUANTITY-1', 材质: 'S925', 订单类型: '样品', 生产要求: '按样品生产', ...fields },
    final_price: '13', final_plate_fee: '0',
  } as LaborQueryRow
}

test('contract exports use the saved sample quantity 1 instead of the original 80 or 120', () => {
  for (const original of [80, 120]) {
    const saved = row({ 下单数量: '1', 数量: original, 报价数量: 200 })
    assert.equal(mapContractList(saved).quantity, '1')
    assert.equal(toContractExportRecord(saved).quantity, 1)
    assert.equal(toPurchaseExportRecord(saved).quantity, 1)
    assert.equal(toContractExportRecord(saved).totalSilverWeight, '')
  }
})

test('quantity compatibility is used only when the more recent quantity field is absent', () => {
  const cases: Array<{ fields: Record<string, unknown>; text: string | null; number: number | '' }> = [
    { fields: { 下单数量: 0, 报价数量: 200, 数量: 80 }, text: '0', number: 0 },
    { fields: { 下单数量: '0', 数量: 120 }, text: '0', number: 0 },
    { fields: { 下单数量: '', 报价数量: 200, 数量: 80 }, text: null, number: '' },
    { fields: { 下单数量: null, 数量: 120 }, text: null, number: '' },
    { fields: { 下单数量: '   ', 数量: 120 }, text: null, number: '' },
    { fields: { 下单数量: [], 数量: 120 }, text: null, number: '' },
    { fields: { 报价数量: '3', 数量: 80 }, text: '3', number: 3 },
    { fields: { 报价数量: '', 数量: 80 }, text: null, number: '' },
    { fields: { 数量: '80' }, text: '80', number: 80 },
    { fields: {}, text: null, number: '' },
    { fields: { 下单数量: [{ text: '2', type: 'text' }], 数量: 80 }, text: '2', number: 2 },
    { fields: { 下单数量: [{ text: '1', type: 'text' }, { text: '20', type: 'text' }], 数量: 80 }, text: '120', number: 120 },
    { fields: { 下单数量: '1,000件', 数量: 80 }, text: '1,000件', number: 1000 },
    { fields: { 下单数量: '2.5', 数量: 80 }, text: '2.5', number: 2.5 },
    { fields: { 下单数量: '待确认', 数量: 80 }, text: '待确认', number: '' },
    { fields: { 下单数量: '1-2', 数量: 80 }, text: '1-2', number: '' },
  ]
  for (const item of cases) {
    const saved = row(item.fields)
    assert.equal(mapLaborList(saved).quantity, item.text, JSON.stringify(item.fields))
    assert.equal(mapContractList(saved).quantity, item.text)
    assert.equal(mapLaborDetail(saved).quoteQuantity, item.text)
    assert.equal(toContractExportRecord(saved).quantity, item.number)
    assert.equal(toPurchaseExportRecord(saved).quantity, item.number)
  }
})

test('quantity-dependent footer totals stay blank for incomplete quantities and retain complete zero totals', async () => {
  for (const quantities of [[''], ['1', ''], ['0', '1']]) {
    for (const kind of ['supplier', 'accessory', 'gold']) {
      const rows = quantities.map(quantity => row({
        下单数量: quantity, 数量: 80, 倒模重量: '2',
        材质: kind === 'gold' ? '18K' : 'S925',
        修改供应商: kind === 'accessory' ? '易发配件' : '数量回归供应商',
      }))
      const options = { loadImage: async () => null }
      const result = kind === 'supplier'
        ? await createSupplierContractWorkbook(rows.map(item => toContractExportRecord(item)), options)
        : await createPurchaseWorkbook(rows.map(item => toPurchaseExportRecord(item)), options)
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(result.buffer as never)
      const sheet = workbook.worksheets[0]!
      const headerRow = kind === 'gold' ? 2 : 3
      const columns = supplierExportHeaderColumns(sheet, headerRow)
      const totalRow = headerRow + 1 + quantities.length
      const headers = kind === 'supplier' ? ['数量', '合计', '总银重']
        : kind === 'gold' ? ['数量', '总金重（g）'] : ['数量']
      for (const header of headers) {
        const value = sheet.getCell(totalRow, columns.get(header)!).value
        if (quantities.includes('')) assert.equal(value, kind === 'gold' && header === '总金重（g）' ? '待确认' : '', `${kind}: ${header} must not show a partial total`)
        else assert.match((value as ExcelJS.CellFormulaValue).formula, /^SUM\(/, `${kind}: ${header}`)
      }
    }
  }
})

test('supplier workbook counts the two sample-only fees once each in the detail and footer totals', async () => {
  const records = ['SAMPLE-1', 'SAMPLE-2'].map(sku => toContractExportRecord({
    ...row({ SKU: sku, 下单数量: '1' }), final_price: '0.000', sample_fee: '40.00',
  }))
  const result = await createSupplierContractWorkbook(records, { loadImage: async () => null })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  for (const line of [4, 5]) {
    assert.equal(sheet.getCell(`L${line}`).value, 40)
    assert.deepEqual(sheet.getCell(`N${line}`).value, { formula: `F${line}*G${line}+N(L${line})+M${line}`, result: 40 })
  }
  assert.deepEqual(sheet.getCell('N6').value, { formula: 'SUM(N4:N5)', result: 80 })
})

test('supplier workbook writes the saved quantity and recalculates row amounts and silver weights', async () => {
  const records = [
    toContractExportRecord(row({ 下单数量: '1', 数量: 80, 倒模重量: '2' })),
    toContractExportRecord({ ...row({ 下单数量: '0', 数量: 120, 倒模重量: '2' }), sample_fee: '40' }),
    toContractExportRecord({ ...row({ 下单数量: '', 数量: 80, 倒模重量: '2' }), sample_fee: '40' }),
  ]
  assert.deepEqual(records.map(record => record.totalSilverWeight), [2, 0, ''])
  const result = await createSupplierContractWorkbook(records, { loadImage: async () => null })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.getCell('F4').value, 1)
  assert.equal(sheet.getCell('F5').value, 0)
  assert.equal(sheet.getCell('F6').value, '')
  assert.equal(sheet.getCell('L4').value, '')
  assert.deepEqual(sheet.getCell('N4').value, { formula: 'F4*G4+N(L4)+M4', result: 13 })
  assert.deepEqual(sheet.getCell('N5').value, { formula: 'F5*G5+N(L5)+M5', result: 40 })
  assert.equal(sheet.getCell('N6').value, '')
  assert.equal(sheet.getCell('N7').value, '')
})

test('accessory and gold workbooks use current quantity including zero and explicit clearing', async () => {
  for (const [material, supplier, sheetName, quantityCell] of [
    ['S925', '易发配件', '易发配件', 'G4'],
    ['18K', '数量回归供应商', '金货', 'F3'],
  ]) {
    for (const [savedQuantity, expected] of [['1', 1], ['0', 0], ['', '']] as const) {
      const record = toPurchaseExportRecord(row({
        材质: material, 修改供应商: supplier, 下单数量: savedQuantity, 数量: 120, 倒模重量: '2',
      }))
      if (material === '18K') assert.equal(record.totalGoldWeight, expected === '' ? '' : expected * 2)
      const result = await createPurchaseWorkbook([record], { loadImage: async () => null })
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(result.buffer as never)
      assert.equal(workbook.getWorksheet(sheetName)!.getCell(quantityCell).value, expected)
    }
  }
})
