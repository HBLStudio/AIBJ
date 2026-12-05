import assert from 'node:assert/strict'
import test from 'node:test'
import { inlineAssignmentPayload, productionInlineAssignmentSchema } from './production-assignment-inline.js'

test('inline assignment accepts one explicit field, never unknown fields or invalid values', () => {
  for (const input of [{ inline: true, urgency: '紧急' }, { inline: true, orderQuantity: 0 }, { inline: true, needsCadConfirmation: false }]) assert.equal(productionInlineAssignmentSchema.safeParse(input).success, true)
  for (const input of [{ inline: true }, { urgency: '紧急' }, { inline: true, orderQuantity: '' }, { inline: true, orderQuantity: -1 }, { inline: true, status: '已完成' }, { inline: true, handlerId: 'other' }]) assert.equal(productionInlineAssignmentSchema.safeParse(input).success, false)
})

test('incomplete historical records can save one cell without inventing missing data', () => {
  const before = { workflowChoicesDeferred: true, remark: '保留', handlerId: 'existing' }
  const saved = inlineAssignmentPayload(before, { inline: true, urgency: '紧急' }, null)
  assert.deepEqual(saved, { ...before, urgency: '紧急' })
  assert.equal('orderType' in saved, false)
  assert.equal('orderQuantity' in saved, false)
  assert.equal('urgency' in before, false)
})

test('deferred choices only finish when all applicable choices exist; samples always have no mold', () => {
  const before = { workflowChoicesDeferred: true, orderType: ['大货'] }
  const first = inlineAssignmentPayload(before, { inline: true, needsCadConfirmation: false, needsProductImages: false }, '大货')
  assert.equal(first.workflowChoicesDeferred, true)
  const second = inlineAssignmentPayload(first, { inline: true, needsMold: false }, '大货')
  assert.equal(second.workflowChoicesDeferred, undefined)
  assert.equal(second.needsProductImages, false)
  const sample = inlineAssignmentPayload(first, { inline: true, orderType: '样品' }, '大货')
  assert.deepEqual(sample.orderType, ['样品'])
  assert.equal(sample.needsMold, false)
  assert.equal(sample.workflowChoicesDeferred, undefined)
  assert.throws(() => inlineAssignmentPayload({}, { inline: true, needsMold: true }, '样品'))
  assert.throws(() => inlineAssignmentPayload({ orderType: ['样品'] }, { inline: true, needsMold: true }, null))
})
