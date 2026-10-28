import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { createProductionInventoryWorkbook } from './production-inventory-export-workbook.js'

test('inventory export moves product/CAD image URL columns to the front', async () => {
  const result = await createProductionInventoryWorkbook([
    { sku: '0000123', requirements: '生产要求甲', supplier: '供应商甲', salesperson: '业务甲', purchaser: '采购甲', productImages: ['https://example.test/product-1'], cadImages: ['https://example.test/cad-1'] },
    { sku: '=SKU()', requirements: '生产要求乙', supplier: '', salesperson: '', purchaser: '' },
  ], new Date('2026-10-27T16:30:00Z'))
  assert.equal(result.fileName, '库存SKU_20261028.xlsx')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.columnCount, 79)
  assert.equal(sheet.rowCount, 3)
  assert.equal(sheet.getCell('A1').value, '产品图')
  assert.equal(sheet.getCell('B1').value, 'CAD图')
  assert.equal(sheet.getCell('C1').value, '*库存sku编号')
  assert.equal(sheet.getCell('D1').value, '*库存sku名称')
  assert.equal(sheet.getCell('CA1').value, '销售负责人')
  for (const [cell, value] of Object.entries({ A2: 'https://example.test/product-1', B2: 'https://example.test/cad-1', C2: '0000123', D2: '生产要求甲', E2: '等待开发', S2: '默认仓库', Y2: '供应商甲', AD2: '业务甲', AE2: '采购甲', CA2: '业务甲', C3: '=SKU()', E3: '等待开发', S3: '默认仓库' })) {
    assert.equal(sheet.getCell(cell).value, value, cell)
  }
  assert.equal(sheet.getCell('C2').numFmt, '@')
  assert.deepEqual(sheet.getImages(), [])
  for (const cell of ['F2', 'G2', 'J2', 'K2', 'AX2', 'AX3', 'Y3', 'AD3', 'AE3', 'CA3', 'A3', 'B3']) assert.equal(sheet.getCell(cell).value, null, cell)
})
