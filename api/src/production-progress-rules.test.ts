import assert from 'node:assert/strict'
import test from 'node:test'
import { progressDay, progressThreshold, progressDue, progressDate } from './production-progress-rules.js'

test('natural days use Beijing dates, including entry day zero and year boundaries', () => {
  assert.equal(progressDay('2026-11-01T23:59:00+08:00', '2026-11-01'), 0)
  assert.equal(progressDay('2026-11-01T23:59:00+08:00', '2026-11-02'), 1)
  assert.equal(progressDay('2026-12-31T16:01:00Z', '2027-01-01'), 0)
  assert.equal(progressDay('2026-12-31T15:59:00Z', '2027-01-01'), 1)
  assert.equal(progressDate(new Date('2026-11-01T16:00:00Z')), '2026-11-02')
  assert.throws(() => progressDay('invalid', '2026-11-01'))
  assert.throws(() => progressDay('2026-01-01', '2026-02-30'))
})

test('sample 15, bulk 10 and exact requirements keywords 6 are inclusive and deduplicated', () => {
  assert.equal(progressThreshold('样品', ''), 15)
  assert.equal(progressThreshold('大货', ''), 10)
  for (const word of ['喷蜡出', '倒模好的铜胚', '倒模好的银胚']) {
    assert.equal(progressThreshold('样品', `要求${word}，请跟进`), 6)
    assert.equal(progressThreshold('大货', word), 6)
  }
  assert.equal(progressThreshold('样品', '银胚'), 15)
  assert.equal(progressThreshold('串珠款', '喷蜡出'), null)
  for (const [type, days] of [['样品', 15], ['大货', 10]] as const) {
    assert.equal(progressDue(type, '', days - 1), false)
    assert.equal(progressDue(type, '', days), true)
    assert.equal(progressDue(type, '', days + 100), true)
    assert.equal(progressDue(type, '喷蜡出', 5), false)
    assert.equal(progressDue(type, '喷蜡出', 6), true)
  }
})
