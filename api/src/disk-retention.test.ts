import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyDiskRetention,
  DISK_RETENTION_AGE,
  DISK_RETENTION_JOB_TYPE,
  ensureDiskRetentionSchedule,
  persistDiskRetentionResult,
  purgeExpiredAuthRecords,
  scheduleNextDiskRetention,
} from './disk-retention.js'

type QueryHandler = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>

function mockPool(queryImpl: QueryHandler) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const query: QueryHandler = async (sql, params) => {
    queries.push({ sql, params })
    return queryImpl(sql, params)
  }
  return { queries, query }
}

test('applyDiskRetention strips old inbound payloads and deletes completed jobs and outbox only', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('UPDATE inbound_events')) return { rows: [], rowCount: 2 }
    if (sql.includes('DELETE FROM jobs')) return { rows: [], rowCount: 3 }
    if (sql.includes('DELETE FROM outbox_messages')) return { rows: [], rowCount: 1 }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const result = await applyDiskRetention(pool as never)
  assert.deepEqual(result, {
    inboundPayloadsCleared: 2,
    completedJobsDeleted: 3,
    completedOutboxDeleted: 1,
  })
  const inbound = pool.queries.find((item) => item.sql.includes('UPDATE inbound_events'))
  const jobs = pool.queries.find((item) => item.sql.includes('DELETE FROM jobs'))
  const outbox = pool.queries.find((item) => item.sql.includes('DELETE FROM outbox_messages'))
  assert.equal(inbound?.params?.[0], DISK_RETENTION_AGE)
  assert.match(inbound?.sql ?? '', /status IN \('processed', 'failed', 'ignored'\)/)
  assert.match(inbound?.sql ?? '', /payload = '\{\}'::jsonb/)
  assert.doesNotMatch(inbound?.sql ?? '', /DELETE FROM inbound_events/)
  assert.doesNotMatch(inbound?.sql ?? '', /'pending'/)
  assert.match(jobs?.sql ?? '', /status = 'completed'/)
  assert.doesNotMatch(jobs?.sql ?? '', /dead_letter/)
  assert.doesNotMatch(jobs?.sql ?? '', /pending|retrying/)
  assert.match(outbox?.sql ?? '', /status = 'completed'/)
  assert.doesNotMatch(outbox?.sql ?? '', /dead_letter/)
})

test('ensureDiskRetentionSchedule leaves a live job alone and inserts when overdue', async () => {
  const existing = mockPool(async (sql) => {
    if (sql.includes("status IN ('pending', 'retrying')")) {
      return { rows: [{ id: 'job-live', status: 'pending', available_at: new Date(), completed_at: null }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const live = await ensureDiskRetentionSchedule(existing as never)
  assert.equal(live?.id, 'job-live')
  assert.equal(existing.queries.some((item) => item.sql.includes('INSERT INTO jobs')), false)

  const overdue = mockPool(async (sql) => {
    if (sql.includes("status IN ('pending', 'retrying')") || sql.includes("status = 'running'")) return { rows: [] }
    if (sql.includes("status = 'completed'")) {
      return { rows: [{ completed_at: new Date(Date.now() - 26 * 60 * 60 * 1000) }] }
    }
    if (sql.includes('INSERT INTO jobs')) {
      return { rows: [{ id: 'job-new', status: 'pending', available_at: new Date() }], rowCount: 1 }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const created = await ensureDiskRetentionSchedule(overdue as never)
  assert.equal(created?.id, 'job-new')
  const insert = overdue.queries.find((item) => item.sql.includes('INSERT INTO jobs'))
  assert.equal(insert?.params?.[0], DISK_RETENTION_JOB_TYPE)
})

test('scheduleNextDiskRetention and persistDiskRetentionResult write the next run', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes("status IN ('pending', 'retrying')")) return { rows: [] }
    if (sql.includes('INSERT INTO jobs')) {
      return { rows: [{ id: 'job-next', status: 'pending', available_at: new Date() }], rowCount: 1 }
    }
    if (sql.includes('UPDATE jobs')) return { rows: [], rowCount: 1 }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const scheduled = await scheduleNextDiskRetention(pool as never)
  assert.equal(scheduled?.id, 'job-next')
  await persistDiskRetentionResult(pool as never, 'job-1', {
    inboundPayloadsCleared: 4,
    completedJobsDeleted: 5,
    completedOutboxDeleted: 6,
  })
  const persist = pool.queries.find((item) => item.sql.includes('UPDATE jobs'))
  assert.equal(persist?.params?.[0], 'job-1')
  assert.match(String(persist?.params?.[1]), /"completedJobsDeleted":5/)
})

test('purgeExpiredAuthRecords deletes only expired auth_sessions and oauth_states in bounded batches', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('DELETE FROM auth_sessions')) return { rows: [], rowCount: 7 }
    if (sql.includes('DELETE FROM oauth_states')) return { rows: [], rowCount: 4 }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const result = await purgeExpiredAuthRecords(pool as never)
  assert.deepEqual(result, { expiredSessionsDeleted: 7, expiredOAuthStatesDeleted: 4 })
  assert.match(pool.queries[0]?.sql ?? '', /expires_at < now\(\) - interval '1 day'/)
  assert.match(pool.queries[1]?.sql ?? '', /expires_at < now\(\) - interval '1 hour'/)
})
