import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldAcceptProductionTaskPaste } from './ProductionCurrentTask'

test('locked production task upload rejects paste', () => {
  assert.equal(shouldAcceptProductionTaskPaste(null, true), false)
})
