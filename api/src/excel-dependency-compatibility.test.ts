import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'

test('Excel export retains extended conditional formatting after the identifier dependency security update', async () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('运行指标')
  sheet.addRows([['处理数量'], [0], [15], [30]])
  sheet.addConditionalFormatting({
    ref: 'A2:A4',
    rules: [{ type: 'dataBar', priority: 1, gradient: false, cfvo: [{ type: 'min' }, { type: 'max' }] }],
  })
  const bytes = await workbook.xlsx.writeBuffer()
  const reopened = new ExcelJS.Workbook()
  await reopened.xlsx.load(bytes)
  const restored = reopened.getWorksheet('运行指标')!
  assert.deepEqual([2, 3, 4].map(row => restored.getCell(row, 1).value), [0, 15, 30])
  const condition = restored.conditionalFormattings[0]
  assert.equal(condition.ref, 'A2:A4')
  assert.equal(condition.rules[0].type, 'dataBar')
  assert.equal(condition.rules[0].gradient, false)
})
