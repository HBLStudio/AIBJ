import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { createProductionInventoryWorkbook } from './production-inventory-export-workbook.js'

test('inventory export prepends product/CAD/LOGO image columns and embeds the combined image', async () => {
  const result = await createProductionInventoryWorkbook([
    { sku: '0000123', requirements: '生产要求甲', supplier: '供应商甲', salesperson: '业务甲', purchaser: '采购甲', productImages: [{ fileToken: 'product-1' }], cadImages: [{ fileToken: 'cad-1' }], combinedImage: { buffer: Buffer.from('png'), extension: 'png' } },
    { sku: '=SKU()', requirements: '生产要求乙', supplier: '', salesperson: '', purchaser: '' },
  ], new Date('2026-10-27T16:30:00Z'))
  assert.equal(result.fileName, '库存SKU_20261028.xlsx')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.columnCount, 80)
  assert.equal(sheet.rowCount, 3)
  assert.equal(sheet.getCell('A1').value, '产品图')
  assert.equal(sheet.getCell('B1').value, 'CAD图')
  assert.equal(sheet.getCell('C1').value, 'LOGO图')
  assert.equal(sheet.getCell('D1').value, '*库存sku编号')
  assert.equal(sheet.getCell('E1').value, '*库存sku名称')
  assert.equal(sheet.getCell('CB1').value, '销售负责人')
  for (const [cell, value] of Object.entries({ D2: '0000123', E2: '生产要求甲', F2: '等待开发', T2: '默认仓库', Z2: '供应商甲', AE2: '业务甲', AF2: '采购甲', CB2: '业务甲', D3: '=SKU()', F3: '等待开发', T3: '默认仓库' })) {
    assert.equal(sheet.getCell(cell).value, value, cell)
  }
  assert.equal(sheet.getCell('D2').numFmt, '@')
  assert.equal(sheet.getImages().length, 1)
  assert.equal(sheet.getImages()[0]!.range.tl.nativeCol, 0)
  assert.equal(sheet.getColumn('C').width, sheet.getColumn('B').width)
  assert.deepEqual(sheet.getCell('C1').style, sheet.getCell('B1').style)
  assert.deepEqual(sheet.getCell('C2').style, sheet.getCell('B2').style)
  for (const cell of ['G2', 'H2', 'K2', 'L2', 'AY2', 'AY3', 'Z3', 'AE3', 'AF3', 'CB3', 'A3', 'B2', 'B3', 'C2', 'C3']) assert.equal(sheet.getCell(cell).value, null, cell)
})

test('inventory export keeps all 77 template headers and styles after the three image columns', async () => {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(fileURLToPath(new URL('../assets/库存sku上传模板.xlsx', import.meta.url)))
  const result = await createProductionInventoryWorkbook([])
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const source = template.worksheets[0]!
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.rowCount, 1)
  assert.equal(sheet.columnCount, 80)
  for (let column = 1; column <= 77; column += 1) {
    assert.deepEqual(sheet.getCell(1, column + 3).value, source.getCell(1, column).value)
    assert.deepEqual(sheet.getCell(1, column + 3).style, source.getCell(1, column).style)
    // ExcelJS omits an explicitly default-width (9) column when serializing.
    assert.equal(sheet.getColumn(column + 3).width ?? 9, source.getColumn(column).width ?? 9)
  }
  assert.equal(sheet.getImages().length, 0)
})
