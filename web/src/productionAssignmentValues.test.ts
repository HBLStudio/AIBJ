import assert from 'node:assert/strict'
import test from 'node:test'
import { assignmentWorkflowValues } from './productionAssignmentValues'

test('assignment shows historical workflow choices using the existing CAD convention', () => {
  assert.deepEqual(assignmentWorkflowValues(null), { needsCadConfirmation: true, needsProductImages: true, needsMold: false })
  assert.deepEqual(assignmentWorkflowValues({ needsCadConfirmation: false, needsProductImages: false, needsMold: true }), { needsCadConfirmation: false, needsProductImages: false, needsMold: true })
  assert.deepEqual(assignmentWorkflowValues({ workflowEntry: 'labor' }), { needsCadConfirmation: false, needsProductImages: true, needsMold: false })
})

test('deferred workflow choices remain unanswered until explicitly selected, including false', () => {
  assert.deepEqual(assignmentWorkflowValues({ workflowChoicesDeferred: true }), {})
  assert.deepEqual(assignmentWorkflowValues({ workflowChoicesDeferred: true, needsCadConfirmation: false, needsProductImages: false, needsMold: false }), { needsCadConfirmation: false, needsProductImages: false, needsMold: false })
})
