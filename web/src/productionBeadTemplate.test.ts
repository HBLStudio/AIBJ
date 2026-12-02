import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { PRODUCTION_GRID_TEMPLATE } from './productionOrderGridModel'
import { parseProductionOrderGridBuffer } from './productionOrderGridImport'

test('the downloaded template permits bead orders throughout its editable range and imports them without workflow choices', async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await readFile(new URL(`../public/${PRODUCTION_GRID_TEMPLATE}`, import.meta.url)) as never)
  const sheet = book.worksheets[0]
  let typeColumn = 0
  let productImagesColumn = 0
  sheet.getRow(1).eachCell((cell, column) => {
    if (cell.value === '订单类型') typeColumn = column
    if (cell.value === '是否需要提供产品影像') productImagesColumn = column
  })
  assert.ok(typeColumn && productImagesColumn)
  for (let row = 2; row <= 101; row++) {
    const allowed = String(sheet.getCell(row, typeColumn).dataValidation.formulae![0]).replace(/^"|"$/g, '').split(',')
    assert.ok(allowed.includes('串珠款'), `Excel row ${row} must allow bead orders`)
    assert.equal(sheet.getCell(row, productImagesColumn).dataValidation.formulae?.[0], '"是,否"')
  }
  const values: Record<string, string> = { 订单类型: '串珠款', 业务SKU: 'BEAD-TEMPLATE', 款式: '戒指', 材质: 'S925', 紧急程度: '正常交期', 下单数量: '2', 生产要求: '按图串珠' }
  sheet.getRow(1).eachCell((cell, column) => { if (values[String(cell.value)]) sheet.getCell(2, column).value = values[String(cell.value)] })
  const bytes = Uint8Array.from(new Uint8Array(await book.xlsx.writeBuffer())).buffer
  const [imported] = await parseProductionOrderGridBuffer(PRODUCTION_GRID_TEMPLATE, bytes)
  assert.deepEqual(imported.orderType, ['串珠款'])
  assert.equal(imported.needsCadConfirmation, false)
  assert.equal(imported.needsProductImages, false)
  assert.equal(imported.needsMold, false)
  assert.equal(imported.sku, 'BEAD-TEMPLATE')
})
