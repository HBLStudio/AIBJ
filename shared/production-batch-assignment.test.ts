import test from 'node:test'
import assert from 'node:assert/strict'
import { productionCanAssignHandler } from './production-actions.js'
import { productionBatchAssignmentMissing } from './production-batch-assignment.js'

test('a saved follower can still be submitted while waiting for assignment', () => {
  const state = { createMethod: 'quote_system', orderType: '样品', voidStatus: null, cadResult: null, sampleResult: null, remakeResult: null, shipped: null, contractExportedAt: null, handlerUnionId: 'follower', orderQuantity: 1, workflowStatus: '待指派跟单员' }
  assert.equal(productionCanAssignHandler(state), true)
  assert.equal(productionCanAssignHandler({ ...state, workflowStatus: '待提交CAD' }), false)
})

test('batch submit requires saved order type, quantity and deferred workflow choices', () => {
  assert.deepEqual(productionBatchAssignmentMissing(null, { workflowChoicesDeferred: true }), ['订单类型', '下单数量', '是否确认 CAD'])
  assert.deepEqual(productionBatchAssignmentMissing('大货', { orderQuantity: 0, workflowChoicesDeferred: true, needsCadConfirmation: false }), ['是否确认模具'])
  assert.deepEqual(productionBatchAssignmentMissing('样品', { orderQuantity: '2', needsCadConfirmation: false }), [])
})
