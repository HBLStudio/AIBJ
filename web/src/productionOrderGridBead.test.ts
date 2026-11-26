import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCreationInputSchema } from '../../shared/production-creation-input'
import { creationGridColumns, creationGridDisplayColumns, fillGridDown, newGridRow, pasteGridCells, updateGridCell } from './productionOrderGridModel'
import { laborEntryColumns } from './laborEntryGridModel'

test('sales production creation offers bead orders without adding them to labor entry', () => {
  assert.deepEqual(creationGridColumns('sales').find(({ key }) => key === 'orderType')!.options, ['样品', '大货', '串珠款'])
  const laborType = laborEntryColumns('design_dev').find((column) => 'key' in column && column.key === 'orderType')!
  assert.ok('key' in laborType)
  assert.deepEqual(laborType.options, ['样品', '大货'])
})

test('selecting bead clears CAD and mold requirements and prevents restoring those steps', () => {
  const bulk = { ...newGridRow(), orderType: ['大货'], needsCadConfirmation: true, needsMold: true }
  const bead = updateGridCell(bulk, 'orderType', '串珠款')
  assert.deepEqual(bead.orderType, ['串珠款'])
  assert.equal(bead.needsCadConfirmation, false)
  assert.equal(bead.needsMold, false)
  assert.equal(updateGridCell(bead, 'needsCadConfirmation', '是').needsCadConfirmation, false)
  assert.equal(updateGridCell(bead, 'needsMold', '是').needsMold, false)
  for (const type of ['样品', '大货', '']) {
    const changed = updateGridCell(bead, 'orderType', type)
    assert.equal(changed.needsCadConfirmation, null)
    assert.equal(changed.needsMold, null)
  }
})

test('bead clipboard rows ignore CAD and mold choices regardless of column order and submit successfully', () => {
  for (const headers of [
    ['订单类型', '需要确认CAD', '需要确认版种'],
    ['需要确认版种', '需要确认CAD', '订单类型'],
  ]) {
    const [row] = pasteGridCells([newGridRow()], 0, 0, [headers, headers.map((header) => header === '订单类型' ? '串珠款' : '是')])
    assert.equal(row.needsCadConfirmation, false)
    assert.equal(row.needsMold, false)
    const parsed = productionCreationInputSchema.parse({
      ...row, creationRole: 'sales', orderType: row.orderType[0], style: '戒指', material: 'S925',
      productionRequirements: '按图串珠', urgency: '正常交期', orderQuantity: '2',
    })
    assert.equal(parsed.orderType, '串珠款')
    assert.equal(parsed.needsCadConfirmation, false)
    assert.equal(parsed.needsMold, false)
  }
})

test('filling bead order type down normalizes every row without changing unrelated fields', () => {
  const source = updateGridCell(newGridRow(), 'orderType', '串珠款')
  const target = { ...newGridRow(), sku: 'KEEP-01', orderType: ['大货'], needsCadConfirmation: true, needsMold: true }
  const column = creationGridDisplayColumns('sales').findIndex((item) => 'key' in item && item.key === 'orderType')
  const rows = fillGridDown([source, target], 0, 1, column)
  assert.deepEqual(rows[1].orderType, ['串珠款'])
  assert.equal(rows[1].needsCadConfirmation, false)
  assert.equal(rows[1].needsMold, false)
  assert.equal(rows[1].sku, 'KEEP-01')
})
