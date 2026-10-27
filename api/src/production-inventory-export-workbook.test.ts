import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { createProductionInventoryWorkbook } from './production-inventory-export-workbook.js'

test('inventory export follows all 77 template columns, defaults and explicit blank image address', async () => {
  const result = await createProductionInventoryWorkbook([
    { sku: '0000123', requirements: '生产要求甲', supplier: '供应商甲', salesperson: '业务甲', purchaser: '采购甲' },
    { sku: '=SKU()', requirements: '生产要求乙', supplier: '', salesperson: '', purchaser: '' },
  ], new Date('2026-10-27T16:30:00Z'))
  assert.equal(result.fileName, '库存SKU_20261028.xlsx')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.columnCount, 77)
  assert.equal(sheet.rowCount, 3)
  assert.equal(sheet.getCell('A1').value, '*库存sku编号')
  assert.equal(sheet.getCell('BY1').value, '销售负责人')
  for (const [cell, value] of Object.entries({ A2: '0000123', B2: '生产要求甲', C2: '等待开发', Q2: '默认仓库', W2: '供应商甲', AB2: '业务甲', AC2: '采购甲', BY2: '业务甲', A3: '=SKU()', C3: '等待开发', Q3: '默认仓库' })) {
    assert.equal(sheet.getCell(cell).value, value, cell)
  }
  assert.equal(sheet.getCell('A2').numFmt, '@')
  assert.deepEqual(sheet.getImages(), [])
  for (const cell of ['D2', 'E2', 'H2', 'I2', 'AV2', 'AV3', 'W3', 'AB3', 'AC3', 'BY3']) assert.equal(sheet.getCell(cell).value, null, cell)
})
