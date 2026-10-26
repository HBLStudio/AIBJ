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

test('batch creation requires a type while eligibility preview can omit the order', () => {
  assert.equal(parseProductionOrderBatchInput({ recordIds: ['quote-1'] }).success, true)
  assert.equal(parseProductionOrderBatchInput({ recordIds: ['quote-1'], order: { needsCadConfirmation: true } }).success, false)
  assert.equal(parseProductionOrderBatchInput({ recordIds: ['quote-1'], order: { orderType: [], needsCadConfirmation: false } }).success, false)
  assert.equal(parseProductionOrderBatchInput({ recordIds: ['quote-1'], order: { orderType: ['样品'], needsCadConfirmation: false } }).success, true)
})
