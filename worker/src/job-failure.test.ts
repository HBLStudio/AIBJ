import assert from 'node:assert/strict'
import test from 'node:test'
import { isPermanentJobError, persistJobFailure } from './job-failure.js'

function createClient(results: Array<{ rowCount?: number; rows?: unknown[] }>) {
  const queries: string[] = []
  return {
    queries,
    client: {
      query: async (sql: string) => {
        queries.push(sql)
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rowCount: 0 }
        return results.shift() ?? { rowCount: 1 }
      },
    },
  }
}

test('persists job, outbox and notification failure state in one transaction', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }, { rowCount: 1 }, { rowCount: 1 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.notification.quote.comment', payload: { outboxId: 'outbox-1', notificationId: 'notification-1' }, attempts: 6, max_attempts: 6,
  }, new Error('feishu_timeout'), 'worker-1')
  assert.deepEqual(result, { updated: true, permanent: false, deadLetter: true, outboxUpdated: true, notificationUpdated: true })
  assert.equal(queries[0], 'BEGIN')
  assert.match(queries[1], /^UPDATE jobs/)
  assert.match(queries[2], /^UPDATE outbox_messages/)
  assert.match(queries[3], /^UPDATE notifications/)
  assert.equal(queries.at(-1), 'COMMIT')
})

test('rolls back when the job lease was lost before failure persistence', async () => {
  const { client, queries } = createClient([{ rowCount: 0 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'noop', payload: null, attempts: 1, max_attempts: 3,
  }, 'failed', 'worker-1')
  assert.equal(result.updated, false)
  assert.equal(result.permanent, false)
  assert.equal(queries[0], 'BEGIN')
  assert.equal(queries[2], 'ROLLBACK')
  assert.match(queries[1], /^UPDATE jobs/)
})

test('honors each job retry limit, including zero retries and limits above the default', async () => {
  for (const [attempts, maxAttempts, expected] of [[1, 1, true], [2, 3, false], [3, 3, true], [6, 9, false], [9, 9, true]] as const) {
    const { client } = createClient([{ rowCount: 1 }])
    const result = await persistJobFailure(client as never, {
      id: 'job-custom-limit', job_type: 'noop', payload: null, attempts, max_attempts: maxAttempts,
    }, new Error('temporary_failure'), 'worker-1')
    assert.equal(result.deadLetter, expected, `attempt ${attempts}/${maxAttempts}`)
  }
})

test('commits the job failure while reporting a concurrently changed outbox', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }, { rowCount: 0 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.quote.sync', payload: { outboxId: 'outbox-1' }, attempts: 1, max_attempts: 3,
  }, 'failed', 'worker-1')
  assert.equal(result.updated, true)
  assert.equal(result.permanent, false)
  assert.equal(result.outboxUpdated, false)
  assert.equal(queries.at(-1), 'COMMIT')
})

test('classifies deterministic payload and record errors as permanent', () => {
  assert.equal(isPermanentJobError(new Error('job_payload_invalid:feishu.quote.sync')), true)
  assert.equal(isPermanentJobError(new Error('quote_sync_record_id_missing')), true)
  assert.equal(isPermanentJobError(new Error('sync_record_not_found')), true)
  assert.equal(isPermanentJobError(new Error('labor_save_record_not_found')), true)
  assert.equal(isPermanentJobError(new Error('labor_feishu_record_missing')), true)
  assert.equal(isPermanentJobError(new Error('RecordIdNotFound')), true)
  assert.equal(isPermanentJobError(new Error('pre_recognition_job_not_found')), true)
  assert.equal(isPermanentJobError(new Error('pre_recognition_images_required')), true)
  assert.equal(isPermanentJobError(new Error('feishu_quote_base_not_configured')), true)
  assert.equal(isPermanentJobError(new Error('external_request_timeout')), false)
  assert.equal(isPermanentJobError(new Error('database_connection_lost')), false)
})

test('dead-letters permanent errors before the retry limit', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.quote.sync', payload: null, attempts: 1, max_attempts: 5,
  }, new Error('RecordIdNotFound'), 'worker-1')
  assert.deepEqual(result, { updated: true, permanent: true, deadLetter: true, outboxUpdated: true, notificationUpdated: true })
  assert.match(queries[1], /^UPDATE jobs/)
})

test('marks inbound_events failed when a job with eventId is dead-lettered', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.new_quote.sync', payload: { eventId: 'evt-1', tableId: 'tbl-1', recordId: 'rec-1' }, attempts: 6, max_attempts: 6,
  }, new Error('feishu_timeout'), 'worker-1')
  assert.equal(result.deadLetter, true)
  assert.equal(queries.some((sql) => sql.includes('UPDATE inbound_events')), true)
  assert.match(queries.find((sql) => sql.includes('UPDATE inbound_events')) ?? '', /status = CASE WHEN \$4 THEN 'failed'/)
})

test('updates labor comment notification status on failure', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }, { rowCount: 1 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.notification.labor.comment', payload: { notificationId: 'notification-1' }, attempts: 6, max_attempts: 6,
  }, new Error('feishu_timeout'), 'worker-1')
  assert.equal(result.notificationUpdated, true)
  assert.equal(queries.some((sql) => sql.includes('UPDATE notifications')), true)
})

test('updates labor submit-review notification status on failure', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }, { rowCount: 1 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.notification.labor.submit_review', payload: { notificationId: 'notification-1' }, attempts: 6, max_attempts: 6,
  }, new Error('feishu_timeout'), 'worker-1')
  assert.equal(result.notificationUpdated, true)
  assert.equal(queries.some((sql) => sql.includes('UPDATE notifications')), true)
})

test('updates labor order-created notification status on failure', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }, { rowCount: 1 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.notification.labor.order_created', payload: { notificationId: 'notification-1' }, attempts: 6, max_attempts: 6,
  }, new Error('feishu_timeout'), 'worker-1')
  assert.equal(result.notificationUpdated, true)
  assert.equal(queries.some((sql) => sql.includes('UPDATE notifications')), true)
})

test('updates labor approve notification status on failure', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }, { rowCount: 1 }])
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.notification.labor.approve', payload: { notificationId: 'notification-1' }, attempts: 6, max_attempts: 6,
  }, new Error('feishu_timeout'), 'worker-1')
  assert.equal(result.notificationUpdated, true)
  assert.equal(queries.some((sql) => sql.includes('UPDATE notifications')), true)
})

test('resolves imported quote recipients from a verified union-id payload user', async () => {
  const { client, queries } = createClient([{ rowCount: 1 }, { rows: [{ union_id: 'on-sales', entity_id: 'quote-1' }] }])
  await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.quote.sync', payload: { recordId: 'rec-1' }, attempts: 1, max_attempts: 6,
  }, 'external_request_timeout', 'worker-1')
  assert.match(queries.find((sql) => sql.includes('payload_user')) ?? '', /id_type.*union_id/)
})
