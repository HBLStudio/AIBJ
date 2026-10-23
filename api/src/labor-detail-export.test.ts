import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { buildLaborDetailExportWorkbook } from './labor-detail-export.js'

test('labor detail export workbook includes requested detail columns and one final procurement cost', async () => {
  const values = ['labor-1', 'SKU-1', null, null, null, '生产要求', 2, 1.2, 0.8, 10, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 88]
  const buffer = await buildLaborDetailExportWorkbook([{ values, images: [[], [], []] }], async () => null)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  const sheet = workbook.getWorksheet('工费明细')!
  assert.deepEqual(sheet.getRow(1).values.slice(1), [
    'ID', 'SKU', '产品图', 'LOGO图', 'CAD图', '生产要求', '数量', '倒模重量', '半成品重量', '倒模费', '执抛费',
    '倒模电镀费', '链条电镀费', '镶工费', '石头成本', '焊接费', '其他费', '珍珠费', '半成品工费', '利润', '采购成本',
  ])
  assert.equal(sheet.getRow(2).getCell(21).value, 88)
  assert.equal(sheet.columnCount, 21)
})
