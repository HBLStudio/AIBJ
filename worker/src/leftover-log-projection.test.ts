import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { RETIRED_FEISHU_LOG_PROJECTION_JOBS } from '../../shared/retired-log-projections.js'
import { handleJob } from './job-handlers.js'

test('leftover Feishu log projection jobs complete local outbox and skip Feishu writes', async () => {
  for (const jobType of RETIRED_FEISHU_LOG_PROJECTION_JOBS) {
    const queries: Array<{ sql: string; params?: unknown[] }> = []
    const logs: Array<{ message: string; fields?: Record<string, unknown> }> = []
    await handleJob(
      {
        query: async (sql: string, params?: unknown[]) => {
          queries.push({ sql, params })
          return { rows: [], rowCount: 1 }
        },
      } as never,
      {} as never,
      {
        id: 'job-1',
        job_type: jobType,
        payload: { outboxId: 'outbox-1', quoteId: 'quote-1' },
        attempts: 1,
        max_attempts: 5,
      },
      { info: (message, fields) => logs.push({ message, fields }) },
    )
    assert.equal(queries.length, 1, jobType)
    assert.match(queries[0].sql, /UPDATE outbox_messages SET status = 'completed'/)
    assert.equal(queries[0].params?.[0], 'outbox-1')
    assert.match(logs[0]?.message ?? '', /Ignoring leftover Feishu log-table projection/)
    assert.equal(logs[0]?.fields?.jobType, jobType)
  }
})

test('leftover Feishu log projection without outboxId does not query', async () => {
  const queries: unknown[] = []
  await handleJob(
    {
      query: async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params })
        return { rows: [] }
      },
    } as never,
    {} as never,
    {
      id: 'job-2',
      job_type: 'feishu.quote.save-record',
      payload: {},
      attempts: 1,
      max_attempts: 5,
    },
    { info: () => undefined },
  )
  assert.equal(queries.length, 0)
})

test('leftover supplier roster jobs skip inbound changes, formula refresh and writeback', async () => {
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_SUPPLIER_ROSTER_TABLE_ID: 'supplier-table' })
  const queries: string[] = []
  const pool = {
    connect: async () => ({
      query: async (sql: string) => {
        queries.push(sql)
        if (sql.includes('FROM reference_records')) return { rows: [{ category: '供应商花名册', feishu_record_id: 'rec-supplier', deleted_at: new Date() }] }
        assert.match(sql, /pg_advisory_(?:lock|unlock)/)
        return { rows: [] }
      },
      release: () => undefined,
    }),
  } as never
  const jobs = [
    { job_type: 'feishu.reference.sync', payload: { tableId: 'supplier-table', recordId: 'rec-supplier', eventId: 'old-event', action: 'deleted' } },
    { job_type: 'feishu.new_quote.sync', payload: { tableId: 'new-quote-table', recordId: 'rec-quote', reason: 'supplier_roster_changed' } },
    { job_type: 'feishu.reference.write', payload: { referenceId: 'supplier', outboxId: 'old-outbox' } },
  ]
  for (const job of jobs) {
    const logs: string[] = []
    queries.length = 0
    await handleJob(pool, config, { ...job, id: 'old-job', attempts: 1, max_attempts: 5 }, { info: (message) => logs.push(message) })
    assert.match(logs[0] ?? '', /Ignoring retired supplier roster/)
    assert.equal(queries.length, job.job_type === 'feishu.reference.write' ? 3 : 0)
  }
})
