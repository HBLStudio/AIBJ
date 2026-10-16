import assert from 'node:assert/strict'
import test from 'node:test'
import { formatBeijingDateTime, formatBeijingMonthDayTime } from './dateTime'

test('formats Beijing datetimes and compact month-day times', () => {
  assert.equal(formatBeijingDateTime('2026-09-01T09:00:00.000Z'), '2026-09-01 17:00:00')
  assert.equal(formatBeijingMonthDayTime('2026-09-01T09:00:00.000Z'), '09-01 17:00')
  assert.equal(formatBeijingMonthDayTime('2026-09-03T02:20:22.000Z'), '09-03 10:20')
  assert.equal(formatBeijingMonthDayTime(null), '')
  assert.equal(formatBeijingMonthDayTime(''), '')
  assert.equal(formatBeijingMonthDayTime('未填写'), '未填写')
})
