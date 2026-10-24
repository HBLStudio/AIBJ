import assert from 'node:assert/strict'
import test from 'node:test'
import { currentShanghaiMonth, parseMonthValue, shiftMonthValue, toMonthValue } from './monthFieldModel'

test('month controls parse only valid stored month values and retain four-digit years', () => {
  assert.deepEqual(parseMonthValue('2026-10'), { year: 2026, month: 10 })
  assert.equal(toMonthValue(1, 1), '0001-01')
  for (const value of ['', '2026-1', '2026-00', '2026-13', '0000-01', '2026-10-01']) assert.equal(parseMonthValue(value), null)
})

test('keyboard month and year navigation crosses years and clamps to supported boundaries', () => {
  assert.equal(shiftMonthValue('2026-12', 1), '2027-01')
  assert.equal(shiftMonthValue('2026-01', -1), '2025-12')
  assert.equal(shiftMonthValue('2026-10', -12), '2025-10')
  assert.equal(shiftMonthValue('0001-01', -12), '0001-01')
  assert.equal(shiftMonthValue('9999-12', 12), '9999-12')
})

test('This month uses the same Shanghai month boundary as production exchange rates', () => {
  assert.equal(currentShanghaiMonth(new Date('2026-09-30T15:59:59Z')), '2026-09')
  assert.equal(currentShanghaiMonth(new Date('2026-09-30T16:00:00Z')), '2026-10')
})
