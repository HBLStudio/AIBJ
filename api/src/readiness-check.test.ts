import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { checkReadiness } from './readiness-check.js'

test('slow readiness retains queue evidence without leaking database errors or changing readiness', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10000 })
  const entries: object[] = []
  const logger = { warn: (entry: object) => { entries.push(entry) } }
  const pool = {
    totalCount: 10, idleCount: 0, waitingCount: 4,
    query: async () => { t.mock.timers.tick(2300); pool.waitingCount = 1; return { rows: [{}] } },
  }
  const result = await checkReadiness(pool as unknown as Pool, logger)
  assert.equal(result.ok, true)
  assert.equal(result.latencyMs, 2300)
  assert.deepEqual(entries, [{ event: 'readiness_database_slow_or_failed', ok: true, latencyMs: 2300, poolBefore: { total: 10, idle: 0, waiting: 4 }, poolAfter: { total: 10, idle: 0, waiting: 1 } }])
})

test('fast database failure stays unavailable and logs only safe counters', async () => {
  const entries: object[] = []
  const result = await checkReadiness({ totalCount: 1, idleCount: 0, waitingCount: 0, query: async () => { throw new Error('postgres://secret@private-host') } } as unknown as Pool, { warn: entry => { entries.push(entry) } })
  assert.equal(result.ok, false)
  assert.equal(entries.length, 1)
  assert.equal(JSON.stringify(entries).includes('secret'), false)
  assert.equal(JSON.stringify(entries).includes('private-host'), false)
})

test('healthy readiness does not add repetitive diagnostic warnings', async () => {
  const entries: object[] = []
  const result = await checkReadiness({ query: async () => ({ rows: [{}] }) } as unknown as Pool, { warn: entry => { entries.push(entry) } })
  assert.equal(result.ok, true)
  assert.equal(entries.length, 0)
})
