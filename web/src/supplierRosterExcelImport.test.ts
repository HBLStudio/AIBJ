import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { supplierImportRows, parseSupplierImportFile } from './supplierRosterExcelImport'

test('supplier import reads reordered columns and preserves Excel row numbers across blanks', () => {
  assert.deepEqual(supplierImportRows([['采购员', '供应商名称'], ['采购甲', ' 供应商甲 '], [], ['采购乙', '供应商乙']]), [
    { rowNumber: 2, supplierName: '供应商甲', purchaser: '采购甲' }, { rowNumber: 4, supplierName: '供应商乙', purchaser: '采购乙' },
  ])
})
test('supplier import rejects duplicate missing unknown headers nontext and excess rows', () => {
  for (const cells of [[['供应商名称', '供应商名称']], [['供应商名称']], [['供应商名称', '采购员', '其他']], [['供应商名称', '采购员'], ['甲', 123]], [['供应商名称', '采购员'], ['甲', '乙', 'extra']], [['供应商名称', '采购员']], [['供应商名称', '采购员'], ...Array.from({ length: 201 }, () => ['甲', '乙'])]]) assert.throws(() => supplierImportRows(cells))
})
test('downloaded supplier template has correct headers and no example suppliers to accidentally import', async () => {
  const { readSheet } = await import('read-excel-file/node')
  const bytes = await readFile(new URL('../public/供应商花名册导入模板.xlsx', import.meta.url))
  const rows = await readSheet(bytes)
  assert.deepEqual(rows[0], ['供应商唯一编号', '供应商名称', '采购员'])
  assert.throws(() => supplierImportRows(rows), /1—200/)
})
test('file input rejects unsupported and oversized files before reading', async () => {
  await assert.rejects(parseSupplierImportFile({ name: 'old.xls', size: 1 } as File), /xlsx/)
  await assert.rejects(parseSupplierImportFile({ name: 'huge.xlsx', size: 129 * 1024 * 1024 } as File), /上限|超过|大/)
})


test('supplier code is preserved from reordered optional column and rejects a numeric code', () => {
  assert.deepEqual(supplierImportRows([['采购员', '供应商唯一编号', '供应商名称'], ['采购甲', ' SUP-00001 ', '供应商甲']]), [
    { rowNumber: 2, supplierName: '供应商甲', purchaser: '采购甲', supplierCode: 'SUP-00001' },
  ])
  assert.deepEqual(supplierImportRows([['供应商唯一编号', '供应商名称', '采购员'], ['', '供应商乙', '采购甲']]), [
    { rowNumber: 2, supplierName: '供应商乙', purchaser: '采购甲' },
  ])
  assert.throws(() => supplierImportRows([['供应商唯一编号', '供应商名称', '采购员'], [1, '供应商乙', '采购甲']]), /唯一编号请填写文本/)
})
