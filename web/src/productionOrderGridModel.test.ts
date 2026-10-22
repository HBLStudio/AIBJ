import assert from 'node:assert/strict'
import test from 'node:test'
import { fillGridDown, newGridRow, orderedGridColumns, parseGridClipboard, pasteGridCells, reorderGridColumn } from './productionOrderGridModel'

test('parses Excel TSV cells with quoted tabs and newlines', () => {
  assert.deepEqual(parseGridClipboard('SKU-1\t"样品"\t"需要\n激光"\nSKU-2\t大货\t正常'), [
    ['SKU-1', '样品', '需要\n激光'], ['SKU-2', '大货', '正常'],
  ])
})

test('pastes a grid into rows and preserves the full order type value', () => {
  const rows = pasteGridCells([newGridRow()], 0, 0, [
    ['SKU', '订单类型', '紧急程度', '下单数量', '生产要求'],
    ['A-1', '样品', '正常交期', '2', '打样'],
    ['A-2', '大货', '紧急', '10', '量产'],
  ])
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((row) => row.orderType[0]), ['样品', '大货'])
  assert.equal(rows[1].productionRequirements, '量产')
})

test('fills a selected column down without changing other fields', () => {
  const rows = pasteGridCells([newGridRow(), newGridRow(), newGridRow()], 0, 0, [['SKU-1']])
  const filled = fillGridDown(rows, 0, 2, 0)
  assert.deepEqual(filled.map((row) => row.sku), ['SKU-1', 'SKU-1', 'SKU-1'])
  assert.deepEqual(filled.map((row) => row.orderType), [[], [], []])
})

test('reorders editable columns while keeping SKU pinned, and pastes by the visible order', () => {
  const order = reorderGridColumn([], 'orderType', 'urgency', true)
  assert.deepEqual(orderedGridColumns(order).slice(0, 4).map((column) => column.key), ['sku', 'urgency', 'orderType', 'orderQuantity'])
  const normalized = orderedGridColumns(['urgency', 'urgency', 'invalid']).map((column) => column.key)
  assert.equal(new Set(normalized).size, normalized.length)
  const rows = pasteGridCells([newGridRow()], 0, 0, [['SKU-1']], order)
  const pasted = pasteGridCells(rows, 0, 1, [['紧急', '样品']], order)
  assert.equal(pasted[0]!.urgency, '紧急')
  assert.deepEqual(pasted[0]!.orderType, ['样品'])
})
