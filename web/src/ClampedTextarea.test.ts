import assert from 'node:assert/strict'
import test from 'node:test'
import { CLAMPED_TEXTAREA_MAX_HEIGHT, CLAMPED_TEXTAREA_MIN_HEIGHT, clampTextareaHeight } from './ClampedTextarea'

test('clampTextareaHeight keeps a short field at the minimum height', () => {
  assert.deepEqual(clampTextareaHeight(80), { height: CLAMPED_TEXTAREA_MIN_HEIGHT, scrollable: false })
})

test('clampTextareaHeight grows with content until the 10-line cap', () => {
  assert.deepEqual(clampTextareaHeight(180), { height: 180, scrollable: false })
  assert.deepEqual(clampTextareaHeight(400), { height: CLAMPED_TEXTAREA_MAX_HEIGHT, scrollable: true })
})
