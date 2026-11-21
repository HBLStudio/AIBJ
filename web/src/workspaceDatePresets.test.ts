import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveWorkspaceDatePreset } from './workspaceDatePresets'

const reference = new Date('2026-11-21T12:00:00.000Z')

test('resolves one-day presets to fixed Beijing calendar dates', () => {
  assert.deepEqual(resolveWorkspaceDatePreset('today', reference), { operator: 'equals', values: ['2026-11-21'] })
  assert.deepEqual(resolveWorkspaceDatePreset('tomorrow', reference), { operator: 'equals', values: ['2026-11-22'] })
  assert.deepEqual(resolveWorkspaceDatePreset('yesterday', reference), { operator: 'equals', values: ['2026-11-20'] })
})

test('resolves calendar week and month presets to inclusive date ranges', () => {
  assert.deepEqual(resolveWorkspaceDatePreset('this_week', reference), { operator: 'between', values: ['2026-11-16', '2026-11-22'] })
  assert.deepEqual(resolveWorkspaceDatePreset('last_week', reference), { operator: 'between', values: ['2026-11-09', '2026-11-15'] })
  assert.deepEqual(resolveWorkspaceDatePreset('this_month', reference), { operator: 'between', values: ['2026-11-01', '2026-11-30'] })
  assert.deepEqual(resolveWorkspaceDatePreset('last_month', reference), { operator: 'between', values: ['2026-10-01', '2026-10-31'] })
})

test('resolves rolling day presets as inclusive ranges containing the selected number of days', () => {
  assert.deepEqual(resolveWorkspaceDatePreset('past_7_days', reference), { operator: 'between', values: ['2026-11-15', '2026-11-21'] })
  assert.deepEqual(resolveWorkspaceDatePreset('next_7_days', reference), { operator: 'between', values: ['2026-11-21', '2026-11-27'] })
  assert.deepEqual(resolveWorkspaceDatePreset('past_30_days', reference), { operator: 'between', values: ['2026-10-23', '2026-11-21'] })
  assert.deepEqual(resolveWorkspaceDatePreset('next_30_days', reference), { operator: 'between', values: ['2026-11-21', '2026-12-20'] })
})

test('uses the Beijing date near UTC midnight and handles leap-month boundaries', () => {
  assert.deepEqual(resolveWorkspaceDatePreset('today', new Date('2026-11-20T16:30:00.000Z')), { operator: 'equals', values: ['2026-11-21'] })
  assert.deepEqual(resolveWorkspaceDatePreset('last_month', new Date('2024-03-15T04:00:00.000Z')), { operator: 'between', values: ['2024-02-01', '2024-02-29'] })
})
