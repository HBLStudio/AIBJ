import assert from 'node:assert/strict'
import test from 'node:test'
import { WORKSPACE_CHECKBOX_COL_WIDTH } from './workspaceStickyColumns'
import { PICKER_INDEX_COL_WIDTH, pickerColumnWidth, pickerFrozenColumns, pickerTableMinWidth } from './referencePickerTable'

test('picker frozen columns pin checkbox then 序号 without gaps', () => {
  const multi = pickerFrozenColumns(true)
  assert.equal(multi.lefts.get('__checkbox'), 0)
  assert.equal(multi.lefts.get('__index'), WORKSPACE_CHECKBOX_COL_WIDTH)
  assert.equal(multi.lastFrozenId, '__index')
  const single = pickerFrozenColumns(false)
  assert.equal(single.lefts.get('__index'), 0)
  assert.equal(single.lefts.has('__checkbox'), false)
  assert.equal(single.lastFrozenId, '__index')
})

test('picker table min width keeps 序号 and data columns from collapsing', () => {
  assert.ok(PICKER_INDEX_COL_WIDTH >= 64)
  assert.ok(pickerColumnWidth('配件SKU') >= 150)
  assert.ok(pickerColumnWidth('配件规格(mm)') >= 160)
  const width = pickerTableMinWidth(['配件SKU', '金属材质', '图片'], true)
  assert.equal(
    width,
    WORKSPACE_CHECKBOX_COL_WIDTH
      + PICKER_INDEX_COL_WIDTH
      + pickerColumnWidth('配件SKU')
      + pickerColumnWidth('金属材质')
      + pickerColumnWidth('图片'),
  )
  assert.equal(pickerTableMinWidth(['配件SKU'], false), PICKER_INDEX_COL_WIDTH + pickerColumnWidth('配件SKU'))
})
