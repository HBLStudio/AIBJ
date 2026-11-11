import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import {
  cancelRecognitionTimeout,
  handleRecognitionTimeout,
  recognitionStartedAtKey,
  recognitionTimeoutIdempotencyKey,
  RECOGNITION_TIMEOUT_MS,
  scheduleRecognitionTimeout,
  stampRecognitionStartIfNeeded,
  syncRecognitionWatch,
} from './recognition-watch.js'

type QueryCall = { sql: string; params?: unknown[] }

function mockClient() {
  const queries: QueryCall[] = []
  return {
    queries,
    client: {
      async query(sql: string, params?: unknown[]) {
        queries.push({ sql, params })
        if (sql.includes('INSERT INTO alert_aggregates')) return { rows: [{ id: 'agg-1' }], rowCount: 1 }
        if (sql.includes('FROM users u')) return { rows: [{ union_id: 'on-admin' }], rowCount: 1 }
        if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 'n-1' }], rowCount: 1 }
        if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'ob-1' }], rowCount: 1 }
        return { rows: [], rowCount: 0 }
      },
    },
  }
}

test('recognition timeout keys start from 识别开始时间', () => {
  assert.equal(recognitionStartedAtKey('2026-09-10T01:00:00.000Z'), '2026-09-10T01:00:00.000Z')
  assert.equal(recognitionStartedAtKey(''), null)
  assert.equal(recognitionTimeoutIdempotencyKey('quote-1', '2026-09-10T01:00:00.000Z'), 'quote.recognition.timeout:quote-1:2026-09-10T01:00:00.000Z')
})

test('stampRecognitionStartIfNeeded only fills 识别开始时间 while 识别中 and empty', () => {
  const now = new Date('2026-09-10T07:10:19.000Z')
  const recognizing: Record<string, unknown> = { 识别状态: '识别中' }
  assert.deepEqual(stampRecognitionStartIfNeeded(recognizing, now), { changed: true, startedAt: '2026-09-10T07:10:19.000Z' })
  assert.equal(recognizing.识别开始时间, '2026-09-10T07:10:19.000Z')
  assert.deepEqual(stampRecognitionStartIfNeeded(recognizing, new Date('2026-09-10T07:11:00.000Z')), {
    changed: false,
    startedAt: '2026-09-10T07:10:19.000Z',
  })
  const idle: Record<string, unknown> = { 款式: '项链' }
  assert.deepEqual(stampRecognitionStartIfNeeded(idle, now), { changed: false, startedAt: null })
  assert.equal(idle.识别开始时间, undefined)
  const imported: Record<string, unknown> = { 识别状态: '识别中', 旧系统ID: 'recOld1' }
  assert.deepEqual(stampRecognitionStartIfNeeded(imported, now), { changed: true, startedAt: '2026-09-10T07:10:19.000Z' })
  assert.equal(imported.识别开始时间, '2026-09-10T07:10:19.000Z')
})

test('cancel deletes unfinished watches so the same startedAt can be rescheduled', async () => {
  const { client, queries } = mockClient()
  await cancelRecognitionTimeout(client, 'quote-1')
  assert.match(queries[0]?.sql ?? '', /DELETE FROM jobs/)
  assert.match(queries[0]?.sql ?? '', /status IN \('pending', 'retrying'\)/)
  assert.equal(queries[0]?.params?.[0], 'quote-1')
  await cancelRecognitionTimeout(client, 'quote-1', '2026-09-10T01:00:00.000Z')
  assert.match(queries[1]?.sql ?? '', /payload->>'startedAt' IS DISTINCT FROM \$2/)
})

test('scheduleRecognitionTimeout uses startedAt plus five minutes', async () => {
  const { client, queries } = mockClient()
  const startedAt = '2026-09-10T01:00:00.000Z'
  await scheduleRecognitionTimeout(client, {
    quoteId: 'quote-1',
    recordId: 'rec-1',
    startedAt,
    now: new Date('2026-09-10T01:00:00.000Z'),
  })
  const insert = queries.find(({ sql }) => sql.includes('INSERT INTO jobs'))
  assert.equal(insert?.params?.[1], 'quote.recognition.timeout')
  assert.equal(insert?.params?.[2], 'quote.recognition.timeout:quote-1:2026-09-10T01:00:00.000Z')
  assert.equal((insert?.params?.[3] as Date).getTime(), Date.parse(startedAt) + RECOGNITION_TIMEOUT_MS)
})

test('scheduleRecognitionTimeout schedules later checks five minutes from now with distinct keys', async () => {
  const { client, queries } = mockClient()
  const now = new Date('2026-09-10T01:10:00.000Z')
  await scheduleRecognitionTimeout(client, {
    quoteId: 'quote-1',
    recordId: 'rec-1',
    startedAt: '2026-09-10T01:00:00.000Z',
    checkNumber: 2,
    now,
  })
  const insert = queries.find(({ sql }) => sql.includes('INSERT INTO jobs'))
  assert.equal(insert?.params?.[2], 'quote.recognition.timeout:quote-1:2026-09-10T01:00:00.000Z:2')
  assert.equal((insert?.params?.[3] as Date).getTime(), now.getTime() + RECOGNITION_TIMEOUT_MS)
  assert.equal((insert?.params?.[0] as { checkNumber?: number }).checkNumber, 2)
})

test('syncRecognitionWatch only clocks 识别中 records that have 识别开始时间', async () => {
  const { client, queries } = mockClient()
  await syncRecognitionWatch(client, { quoteId: 'quote-1', recordId: 'rec-1', fields: { 识别状态: '识别中' } })
  assert.equal(queries.some(({ sql }) => sql.includes('DELETE FROM jobs')), true)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO jobs')), false)

  queries.length = 0
  await syncRecognitionWatch(client, {
    quoteId: 'quote-1',
    recordId: 'rec-1',
    fields: { 识别状态: '识别中', 识别开始时间: '2026-09-10T01:00:00.000Z' },
  })
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'quote.recognition.timeout'), true)

  queries.length = 0
  await syncRecognitionWatch(client, { quoteId: 'quote-1', recordId: 'rec-1', fields: { 识别状态: '识别成功' } })
  assert.equal(queries.some(({ sql }) => sql.includes('DELETE FROM jobs')), true)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO jobs')), false)

  queries.length = 0
  await syncRecognitionWatch(client, { quoteId: 'quote-1', recordId: 'rec-1', fields: { 识别状态: '识别中' }, deleted: true })
  assert.equal(queries.some(({ sql }) => sql.includes('DELETE FROM jobs')), true)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO jobs')), false)

  queries.length = 0
  await syncRecognitionWatch(client, {
    quoteId: 'quote-1',
    recordId: 'rec-1',
    fields: { 识别状态: '识别中', 识别开始时间: '2026-09-10T01:00:00.000Z', 旧系统ID: 'recOld1' },
  })
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'quote.recognition.timeout'), true)
})

function timeoutPool(quote: { id: string; deleted_at: Date | string | null; payload: unknown; feishu_record_id: string | null }) {
  const { client, queries } = mockClient()
  const poolQueries: QueryCall[] = []
  const locked = { ...quote }
  client.query = async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT q.id, q.version')) {
      return {
        rows: [{
          id: quote.id,
          version: 1,
          status: 'business_confirmation',
          sync_status: 'synced',
          payload: quote.payload,
          last_seen_revision: 1,
          owner_union_id: 'on-owner',
          has_return_history: false,
        }],
        rowCount: 1,
      }
    }
    if (sql.includes('FROM quotes') && sql.includes('FOR UPDATE')) return { rows: [locked], rowCount: 1 }
    if (sql.includes('INSERT INTO alert_aggregates')) return { rows: [{ id: 'agg-1' }], rowCount: 1 }
    if (sql.includes('FROM users u')) return { rows: [{ union_id: 'on-admin' }], rowCount: 1 }
    if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 'n-1' }], rowCount: 1 }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'ob-1' }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  }
  const pool = {
    async query(sql: string, params?: unknown[]) {
      poolQueries.push({ sql, params })
      if (sql.includes('FROM quotes WHERE id')) return { rows: [quote], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    connect: async () => ({ ...client, release() {} }),
  } as unknown as Pool
  return { pool, queries, poolQueries }
}

const recognizing = {
  id: 'quote-1',
  deleted_at: null,
  payload: { fields: { 识别状态: '识别中', 识别开始时间: '2026-09-10T01:00:00.000Z' } },
  feishu_record_id: 'rec-1',
}

test('timeout handler does not alert when the quote is gone or no longer 识别中', async () => {
  const deleted = timeoutPool({ ...recognizing, deleted_at: '2026-09-10T01:06:00.000Z' })
  await handleRecognitionTimeout(deleted.pool, loadConfig({ NODE_ENV: 'test', WEB_BASE_URL: 'http://127.0.0.1:5174' }), {
    quoteId: 'quote-1',
    startedAt: '2026-09-10T01:00:00.000Z',
  })
  assert.equal(deleted.queries.some(({ sql }) => sql.includes('alert_aggregates')), false)

  const done = timeoutPool({
    ...recognizing,
    payload: { fields: { 识别状态: '识别成功', 识别开始时间: '2026-09-10T01:00:00.000Z' } },
  })
  await handleRecognitionTimeout(done.pool, loadConfig({ NODE_ENV: 'test', WEB_BASE_URL: 'http://127.0.0.1:5174' }), {
    quoteId: 'quote-1',
    startedAt: '2026-09-10T01:00:00.000Z',
  })
  assert.equal(done.queries.some(({ sql }) => sql.includes('alert_aggregates')), false)
})

test('timeout handler alerts from local 识别中 without waiting on Feishu', async () => {
  const { pool, queries } = timeoutPool(recognizing)
  await handleRecognitionTimeout(pool, loadConfig({ NODE_ENV: 'test', WEB_BASE_URL: 'http://127.0.0.1:5174' }), {
    quoteId: 'quote-1',
    recordId: 'rec-1',
    startedAt: '2026-09-10T01:00:00.000Z',
  })
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO alert_aggregates')), true)
  const notification = queries.find(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.equal(notification?.params?.[1], 'quote.recognition_timeout')
  assert.equal(notification?.params?.[8], 'feishu')
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && String(params?.[2]).endsWith(':1')), true)
})

test('later recognition checks keep polling without repeating the timeout alert', async () => {
  const { pool, queries } = timeoutPool(recognizing)
  await handleRecognitionTimeout(pool, loadConfig({ NODE_ENV: 'test', WEB_BASE_URL: 'http://127.0.0.1:5174' }), {
    quoteId: 'quote-1',
    recordId: 'rec-1',
    startedAt: '2026-09-10T01:00:00.000Z',
    checkNumber: 1,
  })
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO alert_aggregates')), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && String(params?.[2]).endsWith(':2')), true)
})

test('timeout handler syncs the quote when Feishu already left 识别中', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    }
    if (url.includes('/records/batch_get')) {
      return new Response(JSON.stringify({
        code: 0,
        data: { records: [{ record_id: 'rec-1', fields: { 识别状态: '识别成功' } }] },
      }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${url}`)
  }) as typeof fetch
  try {
    const { pool, queries, poolQueries } = timeoutPool(recognizing)
    await handleRecognitionTimeout(pool, loadConfig({
      NODE_ENV: 'test',
      FEISHU_APP_ID: 'app-id',
      FEISHU_APP_SECRET: 'app-secret',
      FEISHU_QUOTE_BASE_TOKEN: 'base-token',
      FEISHU_QUOTE_TABLE_ID: 'table-id',
      WEB_BASE_URL: 'http://127.0.0.1:5174',
    }), { quoteId: 'quote-1', recordId: 'rec-1', startedAt: '2026-09-10T01:00:00.000Z' })
    assert.equal(queries.some(({ sql }) => sql.includes('alert_aggregates')), false)
    assert.equal(poolQueries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.quote.sync'), false)
    const updated = queries.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    assert.ok(updated)
    assert.equal(updated?.params?.[0], 'quote-1')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a failed Feishu GET still alerts from local 识别中', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    }
    throw new Error('external_request_timeout')
  }) as typeof fetch
  try {
    const { pool, queries } = timeoutPool(recognizing)
    await handleRecognitionTimeout(pool, loadConfig({
      NODE_ENV: 'test',
      FEISHU_APP_ID: 'app-id',
      FEISHU_APP_SECRET: 'app-secret',
      FEISHU_QUOTE_BASE_TOKEN: 'base-token',
      FEISHU_QUOTE_TABLE_ID: 'table-id',
      WEB_BASE_URL: 'http://127.0.0.1:5174',
    }), { quoteId: 'quote-1', recordId: 'rec-1', startedAt: '2026-09-10T01:00:00.000Z' })
    assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO alert_aggregates')), true)
    assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && String(params?.[2]).endsWith(':1')), true)
  } finally {
    globalThis.fetch = originalFetch
  }
})
