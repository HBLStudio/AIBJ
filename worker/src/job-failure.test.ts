import assert from 'node:assert/strict'
import test from 'node:test'
import { isPermanentJobError, persistJobFailure } from './job-failure.js'

const dnsFailure = (code = 'ENOTFOUND') => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`getaddrinfo ${code} open.feishu.cn`), { code, hostname: 'open.feishu.cn' }) })

function createClient(results: Array<{ rowCount?: number; rows?: unknown[] }>) {
  const queries: string[] = []
  const parameters: unknown[][] = []
  return {
    queries,
    parameters,
    client: {
      query: async (sql: string, values?: unknown[]) => {
        queries.push(sql)
        parameters.push(values ?? [])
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

test('backs off Feishu DNS failures by delivery type without treating them as permanent', async () => {
  for (const code of ['ENOTFOUND', 'EAI_AGAIN']) {
    for (const [jobType, attempt, expectedMinutes] of [['production.progress.deliver', 1, 1], ['production.progress.deliver', 5, 20], ['feishu.contact.sync', 1, 2], ['feishu.contact.sync', 5, 120]] as const) {
      const { client, queries, parameters } = createClient([{ rowCount: 1 }])
      const result = await persistJobFailure(client as never, { id: 'job-dns', job_type: jobType, payload: {}, attempts: attempt, max_attempts: 6 }, dnsFailure(code), 'worker-1')
      assert.equal(result.deadLetter, false)
      assert.match(queries[1] ?? '', /status = \$3/)
      assert.ok(Number(parameters[1]?.[3]) >= expectedMinutes * 60_000, `${code} ${jobType} attempt ${attempt}: ${parameters[1]?.[3]}`)
      assert.ok(Number(parameters[1]?.[3]) < expectedMinutes * 60_000 + 5_000, `${code} ${jobType} attempt ${attempt}: ${parameters[1]?.[3]}`)
    }
  }
})

test('does not apply Feishu DNS backoff to other transport failures', async () => {
  const { client, parameters } = createClient([{ rowCount: 1 }])
  const error = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET', hostname: 'open.feishu.cn' }) })
  await persistJobFailure(client as never, { id: 'job-reset', job_type: 'production.progress.deliver', payload: {}, attempts: 1, max_attempts: 6 }, error, 'worker-1')
  assert.equal(parameters[1]?.[3], 1000)
})

test('dead-letters a progress delivery with an uncertain send receipt as non-retryable', () => {
  assert.equal(isPermanentJobError(new Error('progress_delivery_receipt_uncertain')), true)
})

test('reschedules a later contact sync after a DNS failure exhausts retries', async () => {
  const { client, queries, parameters } = createClient([{ rowCount: 1 }, { rows: [] }, { rowCount: 1, rows: [{ id: 'next-sync' }] }])
  const result = await persistJobFailure(client as never, { id: 'contact-job', job_type: 'feishu.contact.sync', payload: {}, attempts: 6, max_attempts: 6 }, dnsFailure(), 'worker-1')
  assert.equal(result.deadLetter, true)
  const insertIndex = queries.findIndex((sql) => sql.includes('INSERT INTO jobs'))
  assert.notEqual(insertIndex, -1)
  assert.equal(parameters[insertIndex]?.[0], 'feishu.contact.sync')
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
