import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import {
  buildFeishuSyncRecordFields,
  buildFeishuSyncTypeFields,
  feishuBitableRecordUrl,
  feishuBitableTableUrl,
  feishuSyncKind,
  feishuSyncStatusLabel,
  FEISHU_SYNC_TYPE_DEFINITIONS,
  finalizeFeishuSyncRecord,
  finalizeInboundJobSyncRecord,
  inboundSyncReadAction,
  insertFeishuSyncRecord,
  resolveFeishuSyncAction,
  resolveFeishuSyncType,
  sourceTableForJob,
} from './feishu-sync-events.js'
import { jobIdempotencyKey } from './job-enqueue.js'

const config = loadConfig({
  NODE_ENV: 'test',
  API_HOST: '127.0.0.1',
  API_PORT: '8791',
  FEISHU_QUOTE_BASE_TOKEN: 'quote-base',
  FEISHU_QUOTE_TABLE_ID: 'quote-table',
  FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'labor-base',
  FEISHU_NEW_QUOTE_TABLE_ID: 'labor-table',
  FEISHU_ROLE_BASE_TOKEN: 'role-base',
  FEISHU_ROLE_TABLE_ID: 'role-table',
})

function createClient(results: Array<{ rowCount?: number; rows?: Array<Record<string, unknown>> }>) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  return {
    queries,
    client: {
      query: async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params })
        return results.shift() ?? { rowCount: 0, rows: [] }
      },
    },
  }
}

test('maps inbound Feishu actions to typed local sync events', () => {
  assert.equal(feishuSyncKind('added'), 'created')
  assert.equal(feishuSyncKind('changed'), 'updated')
  assert.equal(feishuSyncKind('deleted'), 'deleted')
  assert.equal(resolveFeishuSyncType('feishu.new_quote.sync', 'added')?.eventName, '确认工费记录新增同步')
  assert.equal(resolveFeishuSyncType('feishu.new_quote.sync', 'changed')?.eventName, '确认工费记录修改同步')
  assert.equal(resolveFeishuSyncType('feishu.quote.sync', 'changed')?.id, 'quote.record.updated')
  assert.equal(resolveFeishuSyncType('feishu.role.sync', 'deleted')?.localTableName, 'users')
  assert.equal(resolveFeishuSyncType('unknown.job', 'added'), null)
  assert.equal(inboundSyncReadAction('added'), 'changed')
  assert.equal(inboundSyncReadAction('changed'), 'changed')
  assert.equal(inboundSyncReadAction('deleted'), 'deleted')
  assert.equal(inboundSyncReadAction(undefined), 'changed')
})

test('keeps inbound sync type definitions covering add change and delete', () => {
  assert.equal(FEISHU_SYNC_TYPE_DEFINITIONS.length, 18)
  assert.deepEqual(
    [...new Set(FEISHU_SYNC_TYPE_DEFINITIONS.map((item) => item.jobType))].sort(),
    ['feishu.new_quote.sync', 'feishu.pearl_price.sync', 'feishu.pre_recognition.sync', 'feishu.quote.sync', 'feishu.reference.sync', 'feishu.role.sync'],
  )
  assert.equal(resolveFeishuSyncType('feishu.pre_recognition.sync', 'changed')?.id, 'pre_recognition.record.updated')
})

test('builds Feishu type and record projection fields', () => {
  const labor = resolveFeishuSyncType('feishu.new_quote.sync', 'added')
  assert.ok(labor)
  assert.deepEqual(buildFeishuSyncTypeFields(labor, 'https://o5mmr8ceee.feishu.cn/base/labor-base?table=labor-table'), {
    同步类型ID: 'labor.record.created',
    事件名称: '确认工费记录新增同步',
    来源数据表名称: '新报价单',
    来源数据表链接: 'https://o5mmr8ceee.feishu.cn/base/labor-base?table=labor-table',
    同步表名称: 'labor_fee_confirmations',
  })
  const fields = buildFeishuSyncRecordFields({
    id: 'sync-1',
    sync_type_id: 'labor.record.updated',
    event_name: '确认工费记录修改同步',
    source_table_name: '新报价单',
    source_table_url: 'https://example/base',
    source_record_id: 'rec-1',
    local_table_name: 'labor_fee_confirmations',
    status: 'succeeded',
    started_at: '2026-09-09T01:00:00.000Z',
    completed_at: '2026-09-09T01:00:05.000Z',
    last_error: null,
  })
  assert.equal(fields.请求ID, 'sync-1')
  assert.equal(fields.同步类型ID, 'labor.record.updated')
  assert.equal(fields.事件名称, '确认工费记录修改同步')
  assert.equal(fields.来源记录ID, 'rec-1')
  assert.equal(fields.同步状态, '成功')
  assert.equal(typeof fields.同步开始时间, 'number')
  assert.equal(typeof fields.同步完成时间, 'number')
  assert.equal('错误信息' in fields, false)
  assert.equal(feishuSyncStatusLabel('failed'), '失败')
  assert.equal(feishuBitableTableUrl('quote-base', 'quote-table'), 'https://o5mmr8ceee.feishu.cn/base/quote-base?table=quote-table')
  assert.equal(feishuBitableRecordUrl('quote-base', 'quote-table', 'rec/1'), 'https://o5mmr8ceee.feishu.cn/base/quote-base?table=quote-table&record=rec%2F1')
  assert.equal(feishuBitableRecordUrl('quote-base', 'quote-table', '  '), null)
  assert.equal(feishuBitableRecordUrl('quote-base', null, 'rec-1'), null)
  assert.equal(feishuBitableRecordUrl(null, 'quote-table', 'rec-1'), null)
})

test('treats generic changed events as added when the local record does not exist', async () => {
  const { client, queries } = createClient([{ rowCount: 0, rows: [] }])
  assert.equal(await resolveFeishuSyncAction(client, {
    jobType: 'feishu.new_quote.sync',
    action: 'changed',
    eventType: 'drive.file.bitable_record_changed_v1',
    tableId: 'labor-table',
    recordId: 'rec-new',
  }), 'added')
  assert.match(queries[0]?.sql ?? '', /production_quotes/)
})

test('keeps explicit add and delete actions without probing local existence', async () => {
  const { client, queries } = createClient([])
  assert.equal(await resolveFeishuSyncAction(client, {
    jobType: 'feishu.quote.sync',
    action: 'added',
    eventType: 'drive.file.bitable_record_changed_v1',
    tableId: 'quote-table',
    recordId: 'rec-1',
  }), 'added')
  assert.equal(await resolveFeishuSyncAction(client, {
    jobType: 'feishu.quote.sync',
    action: 'deleted',
    eventType: 'drive.file.bitable_record_changed_v1',
    tableId: 'quote-table',
    recordId: 'rec-1',
  }), 'deleted')
  assert.equal(queries.length, 0)
})

test('treats a created event type as added when the action is generic changed', async () => {
  const { client, queries } = createClient([])
  assert.equal(await resolveFeishuSyncAction(client, {
    jobType: 'feishu.quote.sync',
    action: 'changed',
    eventType: 'drive.file.bitable_record_created_v1',
    tableId: 'quote-table',
    recordId: 'rec-1',
  }), 'added')
  assert.equal(queries.length, 0)
})

test('does not guess personnel add vs edit from local users', async () => {
  const { client, queries } = createClient([])
  assert.equal(await resolveFeishuSyncAction(client, {
    jobType: 'feishu.role.sync',
    action: 'changed',
    eventType: 'drive.file.bitable_record_changed_v1',
    tableId: 'role-table',
    recordId: 'rec-role',
  }), 'changed')
  assert.equal(queries.length, 0)
})

test('inserts a pending labor created sync record in the webhook transaction', async () => {
  const { client, queries } = createClient([{ rows: [{ id: 'sync-id' }] }])
  const id = await insertFeishuSyncRecord(client, config, {
    jobType: 'feishu.new_quote.sync',
    action: 'added',
    eventId: 'event-1',
    tableId: 'labor-table',
    recordId: 'rec-1',
  })
  assert.equal(id, 'sync-id')
  assert.match(queries[0]?.sql ?? '', /INSERT INTO feishu_sync_records/)
  assert.equal(queries[0]?.params?.[0], 'labor.record.created')
  assert.equal(queries[0]?.params?.[1], '确认工费记录新增同步')
  assert.equal(queries[0]?.params?.[2], '新报价单')
  assert.equal(queries[0]?.params?.[4], 'rec-1')
  assert.equal(queries[0]?.params?.[5], 'labor_fee_confirmations')
})

test('finalizes a succeeded inbound sync without enqueueing a Feishu projection job', async () => {
  const { client, queries } = createClient([{ rows: [{ id: 'sync-id' }] }, { rowCount: 1, rows: [] }])
  const id = await finalizeFeishuSyncRecord(client, {
    eventId: 'event-1',
    tableId: 'labor-table',
    recordId: 'rec-1',
    status: 'succeeded',
  })
  assert.equal(id, 'sync-id')
  assert.match(queries[0]?.sql ?? '', /UPDATE feishu_sync_records/)
  assert.equal(queries.length, 1)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO jobs')), false)
})

test('does not enqueue a projection job while an inbound sync is still retrying', async () => {
  const { client, queries } = createClient([{ rows: [{ id: 'sync-id' }] }])
  const id = await finalizeFeishuSyncRecord(client, {
    eventId: 'event-1',
    recordId: 'rec-1',
    status: 'retrying',
    error: new Error('feishu_timeout'),
  })
  assert.equal(id, 'sync-id')
  assert.equal(queries.length, 1)
})

test('ignores non-inbound jobs when finalizing a sync record from a worker job', async () => {
  const { client, queries } = createClient([])
  assert.equal(await finalizeInboundJobSyncRecord(client, {
    job_type: 'feishu.quote.create',
    payload: { eventId: 'event-1', recordId: 'rec-1' },
  }, 'failed'), null)
  assert.equal(queries.length, 0)
})

test('uses configured source table ids when building Feishu type urls', () => {
  assert.deepEqual(sourceTableForJob('feishu.quote.sync', config, 'event-table'), {
    baseToken: 'quote-base',
    tableId: 'quote-table',
  })
  assert.deepEqual(sourceTableForJob('feishu.new_quote.sync', config, 'event-table'), {
    baseToken: 'labor-base',
    tableId: 'labor-table',
  })
  assert.deepEqual(sourceTableForJob('feishu.role.sync', config, 'event-table'), {
    baseToken: 'role-base',
    tableId: 'role-table',
  })
  assert.deepEqual(sourceTableForJob('feishu.pearl_price.sync', config, 'event-table'), {
    baseToken: 'EIH3bJrSDaPR5fsCSc2cweB8nDd',
    tableId: 'tblB52Zx0dS67NDx',
  })
})

test('uses sync record id and terminal status as the projection idempotency key', () => {
  assert.equal(
    jobIdempotencyKey('feishu.sync_record.project', { syncRecordId: 'sync-1', status: 'succeeded' }),
    'feishu.sync_record.project:sync-1:succeeded',
  )
  assert.equal(
    jobIdempotencyKey('feishu.quote.sync', { eventId: 'event-1', tableId: 'table-1', recordId: 'rec-1' }),
    'feishu.quote.sync:event-1:table-1:rec-1',
  )
})
