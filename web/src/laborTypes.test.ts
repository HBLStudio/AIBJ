import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceColumnHeaderMinWidth, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH } from './WorkspaceListControls'
import { defaultLaborVisibleFields, laborFields, orderStatusOptions } from './laborTypes'

test('sizes labor list columns so headers stay on one line', () => {
  assert.deepEqual(orderStatusOptions, ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核'])
  for (const field of laborFields) {
    assert.ok(field.width, `${field.label} is missing a width`)
    assert.ok(
      (field.width ?? 0) >= workspaceColumnHeaderMinWidth(field.label),
      `${field.label} width ${field.width} is below header minimum ${workspaceColumnHeaderMinWidth(field.label)}`,
    )
  }
  assert.equal(laborFields.find((field) => field.id === 'updatedAt')?.width, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH)
  assert.ok((laborFields.find((field) => field.id === 'laborType')?.width ?? 0) >= workspaceColumnHeaderMinWidth('工费类型'))
  assert.ok((laborFields.find((field) => field.id === 'laborStatus')?.width ?? 0) >= workspaceColumnHeaderMinWidth('流程状态'))
  assert.equal(laborFields.find((field) => field.id === 'orderStatus')?.label, '下单状态')
  assert.ok((laborFields.find((field) => field.id === 'finalAmount')?.width ?? 0) >= workspaceColumnHeaderMinWidth('最终价格'))
  assert.equal(laborFields.find((field) => field.id === 'finalAmount')?.label, '最终价格')
  assert.equal(laborFields.find((field) => field.id === 'purchaseCost')?.label, '采购成本')
  assert.equal(laborFields.find((field) => field.id === 'plateFee')?.label, '版费')
  assert.equal(laborFields.find((field) => field.id === 'finalPlateFee')?.label, '最终版费')
  assert.ok((laborFields.find((field) => field.id === 'purchaseCost')?.width ?? 0) >= workspaceColumnHeaderMinWidth('采购成本'))
  assert.ok((laborFields.find((field) => field.id === 'plateFee')?.width ?? 0) >= workspaceColumnHeaderMinWidth('版费'))
  assert.ok((laborFields.find((field) => field.id === 'finalPlateFee')?.width ?? 0) >= workspaceColumnHeaderMinWidth('最终版费'))
  assert.equal(laborFields.find((field) => field.id === 'materialStyle')?.label, '材质·款式')
  assert.equal(laborFields.find((field) => field.id === 'quantity')?.label, '下单数量')
  assert.deepEqual(defaultLaborVisibleFields.slice(0, 2), ['image', 'materialStyle'])
  assert.deepEqual(
    defaultLaborVisibleFields.slice(defaultLaborVisibleFields.indexOf('finalAmount')),
    ['finalAmount', 'purchaseCost', 'plateFee', 'finalPlateFee', 'updatedAt'],
  )
})
