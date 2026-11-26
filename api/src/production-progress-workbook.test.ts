import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { buildProgressWorkbook } from './production-progress-workbook.js'
import type { ProgressRow } from './production-progress-query.js'

test('real workbook preserves eight business columns, day count, zero and explicit cleared quantity', async () => {
  const row = { id: '1', handler: 'on_example', follower: '跟单甲', sales: '业务甲', supplier: '供应商甲', sku: 'SKU-1', type: '样品',
    payload: { orderQuantity: 0, fields: { 下单数量: 99, 采购下单完成的时间: 1793548800000 } }, started_at: new Date('2026-11-01T23:00:00+08:00'), days: 15,
    business_requirements: '', follower_requirements: '' } satisfies ProgressRow
  const buffer = await buildProgressWorkbook('2026-11-16', [row, { ...row, id: '2', sku: 'SKU-2', payload: { orderQuantity: null, fields: { 下单数量: 99 } } }])
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(buffer as never)
  const sheet = book.worksheets[0]!
  assert.deepEqual((sheet.getRow(4).values as unknown[]).slice(1), ['下单日期', '跟单SKU', '订单类型', '数量', '计时天数', '跟单员', '业务员', '供应商'])
  assert.equal(sheet.getCell('D5').value, '0')
  assert.equal(sheet.getCell('D6').value, '')
  assert.equal(sheet.getCell('E5').value, 15)
  assert.equal(sheet.getCell('F5').value, '跟单甲')
  assert.match(String(sheet.getCell('A2').value), /第0天/)
  assert.ok(sheet.getRow(2).height! >= 42)
  assert.equal(sheet.getCell('E5').fill.type, 'pattern')
})
