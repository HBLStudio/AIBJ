import test from 'node:test'
import assert from 'node:assert/strict'
import { parseProductionOrderBatchInput, parseProductionOrderInput } from './production-orders.js'

test('quote orders reject an omitted or empty type even when CAD is selected', () => {
  for (const input of [{}, { needsCadConfirmation: true }, { orderType: [] }, { orderType: [], needsCadConfirmation: false }]) {
    const parsed = parseProductionOrderInput(input)
    assert.equal(parsed.success, false)
    if (!parsed.success) assert.ok(parsed.error.issues.some((issue) => issue.path[0] === 'orderType'))
  }
})

test('batch creation takes only quote IDs and defers workflow choices to assignment', () => {
  assert.equal(parseProductionOrderBatchInput({ recordIds: ['quote-1'] }).success, true)
  for (const order of [{}, { orderType: ['大货'], needsCadConfirmation: false, needsMold: true, handlerId: 'on-follower', sku: 'override' }]) {
    const parsed = parseProductionOrderBatchInput({ recordIds: ['quote-1'], order })
    assert.equal(parsed.success, true)
    if (parsed.success) assert.deepEqual(parsed.data, { recordIds: ['quote-1'] })
  }
})

test('quote production order input accepts 串珠款 without CAD or mold choices', () => {
  const parsed = parseProductionOrderInput({
    orderType: ['串珠款'],
    orderQuantity: '1',
    urgency: '正常交期',
  })
  assert.equal(parsed.success, true)
  if (parsed.success) {
    assert.equal(parsed.data.orderType[0], '串珠款')
    assert.equal(parsed.data.needsCadConfirmation, false)
    assert.equal(parsed.data.needsMold, false)
  }
})
