import assert from 'node:assert/strict'
import test from 'node:test'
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
