import assert from 'node:assert/strict'
import test from 'node:test'
import { completeSiblingInboundSyncJobs, completeSiblingQuoteSyncJobs } from './inbound-sync-coalesce.js'

function createDb(results: Array<{ rows: Array<Record<string, unknown>> }>) {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  return {
    calls,
    db: {
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params })
        return results.shift() ?? { rows: [] as Array<Record<string, unknown>> }
      },
    },
  }
}

test('completes pending quote sync jobs for the same record and marks their events processed', async () => {
  const createdBefore = new Date('2026-09-11T09:40:00.000Z')
  const { db, calls } = createDb([
    {
      rows: [
        { id: 'job-2', payload: { eventId: 'event-2', recordId: 'rec-1' } },
        { id: 'job-3', payload: { eventId: 'event-3', recordId: 'rec-1' } },
      ],
    },
    { rows: [] },
  ])
  const siblings = await completeSiblingQuoteSyncJobs(db, {
    jobId: 'job-1',
    recordId: 'rec-1',
    createdBefore,
  })
  assert.equal(siblings.length, 2)
  assert.match(calls[0]?.sql ?? '', /job_type = \$4/)
  assert.match(calls[0]?.sql ?? '', /status IN \('pending', 'retrying'\)/)
  assert.match(calls[0]?.sql ?? '', /leased_until IS NULL OR leased_until < now\(\)/)
  assert.match(calls[0]?.sql ?? '', /created_at <= \$3/)
  assert.match(calls[0]?.sql ?? '', /available_at <= \$3/, 'delayed formula refreshes must remain queued until due')
  assert.match(calls[0]?.sql ?? '', /COALESCE\(payload->>'action', ''\) <> 'deleted'/)
  assert.deepEqual(calls[0]?.params, ['job-1', 'rec-1', createdBefore, 'feishu.quote.sync', false])
  assert.match(calls[1]?.sql ?? '', /UPDATE inbound_events/)
  assert.deepEqual(calls[1]?.params, ['rec-1', ['event-2', 'event-3']])
})

test('production order sync can skip pending delete jobs for the same record', async () => {
  const createdBefore = new Date('2026-10-12T07:24:00.000Z')
  const { db, calls } = createDb([
    { rows: [{ id: 'job-2', payload: { eventId: 'event-2', recordId: 'rec-po', action: 'changed' } }] },
    { rows: [] },
  ])
  const siblings = await completeSiblingInboundSyncJobs(db, {
    jobId: 'job-1',
    jobType: 'feishu.production_order.sync',
    recordId: 'rec-po',
    createdBefore,
    skipDeleted: true,
  })
  assert.equal(siblings.length, 1)
  assert.deepEqual(calls[0]?.params, ['job-1', 'rec-po', createdBefore, 'feishu.production_order.sync', true])
})

test('new quote sync can skip pending delete jobs for the same record', async () => {
  const createdBefore = new Date('2026-09-20T04:00:00.000Z')
  const { db, calls } = createDb([
    { rows: [{ id: 'job-2', payload: { eventId: 'event-2', recordId: 'rec-9', action: 'changed' } }] },
    { rows: [] },
  ])
  const siblings = await completeSiblingInboundSyncJobs(db, {
    jobId: 'job-1',
    jobType: 'feishu.new_quote.sync',
    recordId: 'rec-9',
    createdBefore,
    skipDeleted: true,
  })
  assert.equal(siblings.length, 1)
  assert.deepEqual(calls[0]?.params, ['job-1', 'rec-9', createdBefore, 'feishu.new_quote.sync', true])
})

test('does not touch inbound events when coalesced jobs have no event id', async () => {
  const { db, calls } = createDb([
    { rows: [{ id: 'job-2', payload: { recordId: 'rec-1' } }] },
  ])
  const siblings = await completeSiblingQuoteSyncJobs(db, {
    jobId: 'job-1',
    recordId: 'rec-1',
    createdBefore: new Date('2026-09-11T09:40:00.000Z'),
  })
  assert.equal(siblings.length, 1)
  assert.equal(calls.length, 1)
})

test('skips inbound updates when there are no sibling jobs', async () => {
  const { db, calls } = createDb([{ rows: [] }])
  assert.deepEqual(await completeSiblingQuoteSyncJobs(db, {
    jobId: 'job-1',
    recordId: 'rec-1',
    createdBefore: new Date('2026-09-11T09:40:00.000Z'),
  }), [])
  assert.equal(calls.length, 1)
})
