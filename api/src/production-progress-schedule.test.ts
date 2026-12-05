import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureProgressSchedule, summarizeProductionProgress, progressScheduleMaintainer } from './production-progress-schedule.js'
import { loadConfig } from '../../shared/config.js'

test('disabled or unconfirmed configuration never schedules deliveries; configured schedule uses Beijing 10', async () => {
  const calls: unknown[][] = []
  const db = { query: async (_sql: string, values: unknown[]) => { calls.push(values); return { rows: [] } } }
  const config = loadConfig({ NODE_ENV: 'test' })
  await ensureProgressSchedule(db as never, config, new Date('2026-11-01T01:00:00Z'))
  assert.equal(calls.length, 0)
  const enabled = { ...config, PRODUCTION_PROGRESS_ENABLED: true, FEISHU_PRODUCTION_PROGRESS_CHAT_ID: 'oc_example', PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE: 'follower' as const }
  await ensureProgressSchedule(db as never, enabled, new Date('2026-11-01T01:00:00Z'))
  assert.match(String(calls[0]![2]), /2026-11-01/)
  calls.length = 0
  await ensureProgressSchedule(db as never, enabled, new Date('2026-11-01T02:00:00Z'))
  assert.equal(calls.length, 2)
  assert.match(String(calls[1]![2]), /2026-11-02/)
  calls.length = 0
  await summarizeProductionProgress(db as never, enabled, '2026-11-01', new Date('2026-11-02T03:00:00Z'))
  assert.equal(calls.length, 2, 'an expired delayed task still maintains the schedule chain')
  assert.match(String(calls[1]![2]), /2026-11-03/)
})

test('the confirmed day-six source defaults to follower production requirements', () => {
  assert.equal(loadConfig({ NODE_ENV: 'test' }).PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE, 'follower')
})

test('the candidate cannot enqueue a summary until the deployment is settled', async () => {
  let calls = 0
  let active = false
  const db = { query: async () => { calls++; return { rows: [] } } }
  const config = { ...loadConfig({ NODE_ENV: 'test' }), PRODUCTION_PROGRESS_ENABLED: true,
    FEISHU_PRODUCTION_PROGRESS_CHAT_ID: 'oc_example', PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE: 'follower' as const }
  const maintain = progressScheduleMaintainer(db as never, config, 60_000, () => active)
  await maintain(new Date('2026-11-26T07:00:00Z'))
  assert.equal(calls, 0)
  active = true
  await maintain(new Date('2026-11-26T07:01:00Z'))
  assert.equal(calls, 2)
})

test('schedule watchdog retries a failed startup without a process restart and throttles concurrent slots', async () => {
  let calls = 0
  const db = { query: async () => { calls++; if (calls === 1) throw new Error('temporary_database_outage'); return { rows: [] } } }
  const config = { ...loadConfig({ NODE_ENV: 'test' }), PRODUCTION_PROGRESS_ENABLED: true,
    FEISHU_PRODUCTION_PROGRESS_CHAT_ID: 'oc_example', PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE: 'follower' as const }
  const maintain = progressScheduleMaintainer(db as never, config)
  await assert.rejects(maintain(new Date('2026-11-01T01:00:00Z')), /temporary/)
  await maintain(new Date('2026-11-01T01:00:30Z'))
  assert.equal(calls, 1)
  await Promise.all([maintain(new Date('2026-11-01T01:01:00Z')), maintain(new Date('2026-11-01T01:01:00Z'))])
  assert.equal(calls, 2)
})
