import assert from 'node:assert/strict'
import test from 'node:test'
import { persistJobFailure } from './job-failure.js'
import { isTransientInboundReadFailure, transientInboundRetryDelayMs } from './inbound-transient-retry.js'

function recorder() {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  return {
    calls,
    client: {
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params })
        return { rows: [], rowCount: 1 }
      },
    },
  }
}

test('read retries back off with jitter and stay capped during a long outage', () => {
  assert.equal(transientInboundRetryDelayMs(1, 0), 15_000)
  assert.equal(transientInboundRetryDelayMs(2, 0), 30_000)
  assert.equal(transientInboundRetryDelayMs(6, 0), 480_000)
  assert.equal(transientInboundRetryDelayMs(1, 1), 18_000)
  assert.equal(transientInboundRetryDelayMs(1_000_000, 1), 900_000)
  assert.equal(isTransientInboundReadFailure({ job_type: 'feishu.quote.sync', payload: null }, 'external_request_timeout'), false)
})

for (const jobType of ['feishu.quote.sync', 'feishu.new_quote.sync']) {
  for (const message of ['Data not ready, please try again later', 'external_request_timeout']) {
    test(`${jobType} continues retrying ${message} after the ordinary retry limit`, async () => {
      const { client, calls } = recorder()
      const result = await persistJobFailure(client as never, {
        id: 'job-1', job_type: jobType,
        payload: { eventId: 'event-1', tableId: 'table-1', recordId: 'rec-1' },
        attempts: 8, max_attempts: 6,
      }, new Error(message), 'worker-1')
      assert.equal(result.updated, true)
      assert.equal(result.deadLetter, false)
      const update = calls.find((call) => call.sql.includes('UPDATE jobs'))
      assert.equal(update?.params?.[2], 'retrying')
      assert.ok(Number(update?.params?.[3]) >= 60_000)
      assert.ok(Number(update?.params?.[3]) <= 15 * 60_000)
      const inbound = calls.find((call) => call.sql.includes('UPDATE inbound_events'))
      assert.equal(inbound?.params?.[3], false)
      assert.equal(calls.some((call) => call.sql.includes('alert_aggregates')), false)
    })
  }
}

test('transient record failures defer sibling reads in the same transaction', async () => {
  const { client, calls } = recorder()
  await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.quote.sync',
    payload: { tableId: 'table-1', recordId: 'rec-1' }, attempts: 2, max_attempts: 6,
  }, new Error('Data not ready, please try again later'), 'worker-1')
  const deferred = calls.find((call) => call.sql.includes('GREATEST(available_at'))
  assert.ok(deferred)
  assert.ok(deferred.sql.includes("status IN ('pending', 'retrying')"))
  assert.match(deferred.sql, /payload->>'recordId'/)
  assert.match(deferred.sql, /tableId/)
  assert.match(deferred.sql, /outboxId/)
  assert.equal(calls[0]?.sql, 'BEGIN')
  assert.equal(calls.at(-1)?.sql, 'COMMIT')
})

test('lease loss does not defer siblings or write lifecycle notifications', async () => {
  const calls: string[] = []
  const client = { query: async (sql: string) => { calls.push(sql); return { rows: [], rowCount: 0 } } }
  const result = await persistJobFailure(client as never, {
    id: 'job-1', job_type: 'feishu.quote.sync', payload: { recordId: 'rec-1' }, attempts: 8, max_attempts: 6,
  }, new Error('external_request_timeout'), 'worker-1')
  assert.equal(result.updated, false)
  assert.equal(calls.length, 3)
  assert.equal(calls.at(-1), 'ROLLBACK')
})

test('writes, unknown failures, missing identities and deleted records retain bounded retries', async () => {
  for (const [jobType, payload, message] of [
    ['feishu.quote.create', { recordId: 'rec-1' }, 'external_request_timeout'],
    ['feishu.quote.sync', { recordId: 'rec-1', outboxId: 'outbox-1' }, 'external_request_timeout'],
    ['feishu.quote.sync', { recordId: 'rec-1', action: 'deleted' }, 'external_request_timeout'],
    ['feishu.quote.sync', {}, 'external_request_timeout'],
    ['feishu.quote.sync', { recordId: 'rec-1' }, 'permission_denied'],
    ['feishu.quote.sync', { recordId: 'rec-1' }, 'RecordIdNotFound'],
  ] as const) {
    const { client } = recorder()
    const result = await persistJobFailure(client as never, {
      id: 'job-1', job_type: jobType, payload, attempts: 6, max_attempts: 6,
    }, new Error(message), 'worker-1')
    assert.equal(result.deadLetter, true, `${jobType}: ${message}`)
  }
})
