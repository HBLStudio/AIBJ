import assert from 'node:assert/strict'
import test from 'node:test'
import { initialRows, syncCastingFeeRowForWeight, withCastingFeeRow } from './quote-detail-reference.js'

test('initial detail fees use the current weight, including an explicit clearing', () => {
  const raw = '{"倒模重量":"20"}'
  assert.equal(initialRows(raw, [], 'S925', '耳夹', '23.5').find((row) => row.groupKey === '倒模费')?.quantity, '23.5')
  assert.equal(initialRows(raw, [], 'S925', '耳夹', '').length, 0)
  assert.equal(withCastingFeeRow([], raw, true, 'S925', '耳夹', '25')[0]?.quantity, '25')
})

test('changing weight preserves a manually entered casting fee subtotal', () => {
  const rows = withCastingFeeRow([], '{"倒模重量":"20"}', true, 'S925', '耳夹')
  const updated = syncCastingFeeRowForWeight([{ ...rows[0]!, subtotal: '15' }], '23.5', true, 'S925', '耳夹')
  assert.equal(updated[0]?.quantity, '23.5')
  assert.equal(updated[0]?.subtotal, '15')
})
