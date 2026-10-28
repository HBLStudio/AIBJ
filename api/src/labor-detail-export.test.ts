import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { buildLaborDetailExportWorkbook } from './labor-detail-export.js'

const onePixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9aQAAAABJRU5ErkJggg==', 'base64')

test('labor detail export workbook includes requested detail columns and one final procurement cost', async () => {
  const values = ['labor-1', 'SKU-1', null, null, null, '自营纯银', '生产要求', 2, 1.2, 0.8, 10, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 88, 12.5, 30]
  const buffer = await buildLaborDetailExportWorkbook([{ values, images: [[], [], []] }], async () => null)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  const sheet = workbook.getWorksheet('工费明细')!
  assert.deepEqual(sheet.getRow(1).values.slice(1), [
    'ID', 'SKU', '产品图', 'LOGO图', 'CAD图', '供应商名称', '生产要求', '数量', '倒模重量', '半成品重量', '倒模费', '执抛费',
    '倒模电镀费', '链条电镀费', '镶工费', '石头成本', '焊接费', '其他费', '珍珠费', '半成品工费', '利润', '采购成本', '最终确认价格', '最终版费',
  ])
  values.forEach((value, index) => assert.equal(sheet.getRow(2).getCell(index + 1).value, value))
  assert.equal(sheet.getRow(2).getCell(22).value, 88)
  assert.equal(sheet.columnCount, 24)
  assert.equal(sheet.getRow(2).getCell(3).value, null)
  assert.equal(sheet.getRow(2).getCell(5).value, null)
})

test('labor detail export tiles images within their cells and omits attachment filenames', async () => {
  const attachments = [
    { fileToken: 'product-1', name: 'image.png' },
    { fileToken: 'product-2', name: 'second.png' },
    { fileToken: 'cad-file', name: 'drawing.dxf' },
  ]
  const buffer = await buildLaborDetailExportWorkbook([{
    values: ['labor-1', 'SKU-1', null, null, null, '自营纯银', '生产要求', 2],
    images: [attachments, [], [attachments[2]]],
  }], async (ref) => ref.fileToken === 'cad-file'
    ? { buffer: Buffer.from('DXF'), contentType: 'application/dxf', name: ref.name }
    : { buffer: onePixelPng, contentType: 'image/png', name: ref.name })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  const sheet = workbook.getWorksheet('工费明细')!
  assert.equal(sheet.getRow(2).getCell(3).value, null)
  assert.equal(sheet.getRow(2).getCell(5).value, null)
  const anchors = sheet.getImages().map((image) => image.range.tl)
  assert.equal(anchors.length, 2)
  assert.equal(anchors[0]?.nativeCol, 2)
  assert.equal(anchors[0]?.nativeRow, 1)
  assert.equal(anchors[1]?.nativeCol, 2)
  assert.equal(anchors[1]?.nativeRow, 1)
  assert.notEqual(anchors[0]?.nativeColOff, anchors[1]?.nativeColOff)
})
