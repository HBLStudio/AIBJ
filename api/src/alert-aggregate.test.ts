import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALERT_AGGREGATE_WINDOW_MS,
  ALERT_SUMMARY_RECIPIENT_NAMES,
  classifyAlertErrorCode,
  feishuTableFromJobType,
  handleAlertAggregateSummary,
  recordSimilarAlert,
  requestIdsInAlertMessages,
  shouldSendAlertAggregateSummary,
} from './alert-aggregate.js'

type QueryCall = { sql: string; params?: unknown[] }

function mockQueryable(handlers: Array<(sql: string, params?: unknown[]) => { rows?: Array<Record<string, unknown>>; rowCount?: number } | undefined>) {
  const queries: QueryCall[] = []
  return {
    queries,
    client: {
      async query(sql: string, params?: unknown[]) {
        queries.push({ sql, params })
        for (const handler of handlers) {
          const result = handler(sql, params)
          if (result) return result
        }
        return { rows: [], rowCount: 0 }
      },
    },
  }
}

test('classifies similar-failure keys from job type and error text', () => {
  assert.equal(classifyAlertErrorCode('RecordIdNotFound: missing'), 'RecordIdNotFound')
  assert.equal(classifyAlertErrorCode('external_request_timeout'), 'external_request_timeout')
  assert.equal(feishuTableFromJobType('feishu.new_quote.update'), 'new_quote')
  assert.equal(feishuTableFromJobType('feishu.quote.sync'), 'quote')
  assert.equal(feishuTableFromJobType('feishu.reference.sync'), 'reference')
  assert.equal(feishuTableFromJobType('feishu.pearl_price.sync'), 'reference')
})

test('first similar failure notifies immediately and schedules a one-hour summary', async () => {
  const { client, queries } = mockQueryable([
    (sql) => sql.includes('INSERT INTO alert_aggregates') ? { rows: [{ id: 'agg-1' }], rowCount: 1 } : undefined,
    (sql) => sql.includes('FROM users u') ? { rows: [{ union_id: 'on-admin' }], rowCount: 1 } : undefined,
    (sql) => sql.includes('INSERT INTO notifications') ? { rows: [{ id: 'n-1' }], rowCount: 1 } : undefined,
    (sql) => sql.includes('INSERT INTO outbox_messages') ? { rows: [{ id: 'ob-1' }], rowCount: 1 } : undefined,
  ])
  const result = await recordSimilarAlert(client, {
    operationType: 'feishu.quote.sync',
    feishuTable: 'quote',
    errorCode: 'RecordIdNotFound',
    message: 'RecordIdNotFound: rec-1',
    notificationType: 'sync.dead_letter',
    title: '需要管理员处理',
    deliveryChannel: 'system',
  })
  assert.deepEqual(result, { first: true, count: 1, aggregateId: 'agg-1' })
  assert.equal(queries.some(({ sql }) => sql.includes('pg_advisory_xact_lock')), true)
  const notification = queries.find(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.equal(notification?.params?.[1], 'sync.dead_letter')
  assert.equal(notification?.params?.[8], 'system')
  const recipients = queries.find(({ sql }) => sql.includes('FROM users u'))
  assert.match(recipients?.sql ?? '', /r\.code = 'super_admin'/)
  const summaryJob = queries.find(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'alert.aggregate.summary')
  assert.ok(summaryJob)
  assert.equal(summaryJob?.params?.[2], 'alert.aggregate.summary:agg-1')
  const availableAt = summaryJob?.params?.[3] as Date
  assert.ok(availableAt.getTime() >= Date.now() + ALERT_AGGREGATE_WINDOW_MS - 5_000)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && String(params?.[1] ?? '').includes('feishu.notification')), false)
})

test('subsequent similar failures in the window only increment the count', async () => {
  const { client, queries } = mockQueryable([
    (sql) => sql.includes('FROM alert_aggregates') ? { rows: [{ id: 'agg-1', occurrence_count: 1 }], rowCount: 1 } : undefined,
  ])
  const result = await recordSimilarAlert(client, {
    operationType: 'feishu.quote.sync',
    feishuTable: 'quote',
    errorCode: 'RecordIdNotFound',
    message: 'RecordIdNotFound: rec-2',
    notificationType: 'sync.dead_letter',
    title: '需要管理员处理',
  })
  assert.deepEqual(result, { first: false, count: 2, aggregateId: 'agg-1' })
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('occurrence_count = occurrence_count + 1')), true)
})

test('recordSimilarAlert tolerates a mock result without rows', async () => {
  const { client } = mockQueryable([
    () => ({ rowCount: 1 }),
  ])
  const result = await recordSimilarAlert(client, {
    operationType: 'feishu.quote.sync',
    feishuTable: 'quote',
    errorCode: 'RecordIdNotFound',
    message: 'RecordIdNotFound',
    notificationType: 'sync.dead_letter',
    title: '需要管理员处理',
  })
  assert.deepEqual(result, { first: true, count: 1, aggregateId: null })
})

test('summary job sends Feishu only when the window counted more than one failure', async () => {
  const single = mockQueryable([
    (sql) => sql.includes('FROM alert_aggregates') ? { rows: [{ id: 'agg-1', occurrence_count: 1, operation_type: 'feishu.quote.sync', feishu_table: 'quote', error_code: 'RecordIdNotFound' }], rowCount: 1 } : undefined,
  ])
  await handleAlertAggregateSummary(single.client, 'agg-1')
  assert.equal(single.queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)

  const many = mockQueryable([
    (sql) => sql.includes('FROM alert_aggregates') ? {
      rows: [{
        id: 'agg-2',
        occurrence_count: 4,
        operation_type: 'feishu.quote.sync',
        feishu_table: 'quote',
        error_code: 'RecordIdNotFound',
        first_message: 'first',
        last_message: 'last',
      }],
      rowCount: 1,
    } : undefined,
    (sql) => sql.includes('FROM users u') ? { rows: [{ union_id: 'on-admin' }], rowCount: 1 } : undefined,
    (sql) => sql.includes('INSERT INTO notifications') ? { rows: [{ id: 'n-sum' }], rowCount: 1 } : undefined,
    (sql) => sql.includes('INSERT INTO outbox_messages') ? { rows: [{ id: 'ob-sum' }], rowCount: 1 } : undefined,
  ])
  await handleAlertAggregateSummary(many.client, 'agg-2')
  const notification = many.queries.find(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.equal(notification?.params?.[1], 'alert.aggregate.summary')
  assert.equal(notification?.params?.[8], 'feishu')
  const recipients = many.queries.find(({ sql }) => sql.includes('FROM users u'))
  assert.deepEqual(recipients?.params, [[...ALERT_SUMMARY_RECIPIENT_NAMES]])
  assert.match(recipients?.sql ?? '', /u\.name = ANY/)
  assert.doesNotMatch(recipients?.sql ?? '', /JOIN roles r ON r\.id = ra\.role_id AND r\.code = 'super_admin'/)
  assert.equal(many.queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.notification.alert.aggregate.summary'), true)
})

test('hourly summary is not sent when the dead letters in that window were already handled', async () => {
  assert.equal(shouldSendAlertAggregateSummary(2, 2, 0), false)
  assert.equal(shouldSendAlertAggregateSummary(2, 0, 0), true)
  assert.deepEqual(requestIdsInAlertMessages(
    '原因：feishu_message_uuid_invalid。 请求 ID：398508a1-75f4-438c-b87b-ec2d83acd850',
    '请求 ID：D220273C-C85B-4844-8932-F0A6C0C19949',
  ), ['398508a1-75f4-438c-b87b-ec2d83acd850', 'd220273c-c85b-4844-8932-f0a6c0c19949'])

  const archived = mockQueryable([
    (sql) => sql.includes('FROM alert_aggregates') ? {
      rows: [{
        id: 'agg-recog',
        occurrence_count: 2,
        operation_type: 'feishu.notification.quote.recognition_success',
        feishu_table: 'notification',
        error_code: 'feishu_message_uuid_invalid',
        window_started_at: '2026-09-23T02:20:01.177Z',
        window_ends_at: '2026-09-23T03:20:01.177Z',
        first_message: '请求 ID：398508a1-75f4-438c-b87b-ec2d83acd850',
        last_message: '请求 ID：d220273c-c85b-4844-8932-f0a6c0c19949',
      }],
      rowCount: 1,
    } : undefined,
    (sql) => sql.includes('dead_lettered_at') ? { rows: [{ total_count: '2', open_count: '0' }], rowCount: 1 } : undefined,
  ])
  await handleAlertAggregateSummary(archived.client, 'agg-recog')
  assert.equal(archived.queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)
  assert.equal(archived.queries.some(({ sql }) => sql.includes('id = ANY')), false)

  const retried = mockQueryable([
    (sql) => sql.includes('FROM alert_aggregates') ? {
      rows: [{
        id: 'agg-retried',
        occurrence_count: 2,
        operation_type: 'feishu.notification.quote.recognition_success',
        feishu_table: 'notification',
        error_code: 'feishu_message_uuid_invalid',
        window_started_at: '2026-09-23T02:20:01.177Z',
        window_ends_at: '2026-09-23T03:20:01.177Z',
        first_message: '请求 ID：398508a1-75f4-438c-b87b-ec2d83acd850',
        last_message: '请求 ID：d220273c-c85b-4844-8932-f0a6c0c19949',
      }],
      rowCount: 1,
    } : undefined,
    (sql) => sql.includes('dead_lettered_at') ? { rows: [{ total_count: '0', open_count: '0' }], rowCount: 1 } : undefined,
    (sql) => sql.includes('id = ANY') ? { rows: [{ total_count: '2', open_count: '0' }], rowCount: 1 } : undefined,
  ])
  await handleAlertAggregateSummary(retried.client, 'agg-retried')
  assert.equal(retried.queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)
})
