import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteIsUrgent, quoteUrgentMode } from './quote-urgent.js'

test('quoteIsUrgent is only true in quote review with urgent_at', () => {
  assert.equal(quoteIsUrgent('报价审核', '2026-09-29T00:00:00.000Z'), true)
  assert.equal(quoteIsUrgent('quote_review', new Date('2026-09-29T00:00:00.000Z')), true)
  assert.equal(quoteIsUrgent('报价审核', null), false)
  assert.equal(quoteIsUrgent('业务确认', '2026-09-29T00:00:00.000Z'), false)
  assert.equal(quoteIsUrgent('审核通过', '2026-09-29T00:00:00.000Z'), false)
  assert.equal(quoteIsUrgent('退回业务', '2026-09-29T00:00:00.000Z'), false)
})

test('quoteUrgentMode sets on urgent or urgent submit, keeps transfer, otherwise clears', () => {
  assert.equal(quoteUrgentMode('urgent'), 'set')
  assert.equal(quoteUrgentMode('submit_review', true), 'set')
  assert.equal(quoteUrgentMode('submit_review', false), 'clear')
  assert.equal(quoteUrgentMode('submit_review'), 'clear')
  assert.equal(quoteUrgentMode('transfer'), 'keep')
  assert.equal(quoteUrgentMode('approve'), 'clear')
  assert.equal(quoteUrgentMode('return'), 'clear')
})
