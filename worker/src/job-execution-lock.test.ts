import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { withJobExecutionLock } from './job-execution-lock.js'

test('an expired notification lease cannot start a concurrent delivery of the same notification', async () => {
  const locks = new Set<string>()
  let released = 0
  const pool = {
    connect: async () => ({
      query: async (sql: string, values: string[]) => {
        const key = values[0]
        if (sql.includes('pg_try_advisory_lock')) {
          if (locks.has(key)) return { rows: [{ locked: false }] }
          locks.add(key)
          return { rows: [{ locked: true }] }
        }
        locks.delete(key)
        return { rows: [] }
      },
      release() { released += 1 },
    }),
  } as unknown as Pool
  const job = { id: 'job-1', job_type: 'feishu.notification.quote.comment', payload: { notificationId: 'notice-1' } }
  const barrier = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  let deliveries = 0
  const first = withJobExecutionLock(pool, job, async () => { deliveries += 1; started.resolve(); await barrier.promise })
  await started.promise
  assert.equal(await withJobExecutionLock(pool, { ...job, id: 'retry-job' }, async () => { deliveries += 1 }), false)
  assert.equal(deliveries, 1)
  barrier.resolve()
  assert.equal(await first, true)
  assert.equal(locks.size, 0)
  assert.equal(await withJobExecutionLock(pool, job, async () => {}), true)
  assert.equal(released, 3)
})

test('delivery failures unlock the notification and an unlock failure discards the connection', async () => {
  const releases: boolean[] = []
  let unlockFails = false
  const pool = { connect: async () => ({
    query: async (sql: string) => {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] }
      if (unlockFails) throw new Error('connection lost')
      return { rows: [] }
    },
    release(discard: boolean) { releases.push(discard) },
  }) } as unknown as Pool
  const job = { id: 'job-1', job_type: 'feishu.notification.production.text', payload: {} }
  await assert.rejects(withJobExecutionLock(pool, job, async () => { throw new Error('delivery failed') }), /delivery failed/)
  unlockFails = true
  await withJobExecutionLock(pool, job, async () => {})
  assert.deepEqual(releases, [false, true])
})

test('business handlers retain their existing record locking without reserving another connection', async () => {
  const pool = { connect: async () => { throw new Error('unexpected connection') } } as unknown as Pool
  let ran = false
  assert.equal(await withJobExecutionLock(pool, { id: 'job-1', job_type: 'feishu.quote.sync', payload: {} }, async () => { ran = true }), true)
  assert.equal(ran, true)
})
