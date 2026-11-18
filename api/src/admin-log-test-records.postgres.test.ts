import assert from 'node:assert/strict'
import test from 'node:test'
import { handleAlertAggregateSummary } from './alert-aggregate.js'
import { loadNotificationProjection, projectNotificationToFeishu } from './feishu-notification-projection.js'
import { sendBusinessNotification } from './feishu-business-notifications.js'
import { writeNotification } from './notification-writer.js'
import { handleNotificationJob } from '../../worker/src/notification-jobs.js'
import { bypassFixture, other, owner, postgresOnly, seedExports, seedRecords, uuid } from '../test-helpers/test-record-bypass.js'

test('operations comment totals, pages and searches exclude quote and parent-marked labor comments for every administrator', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  for (const n of [10, 11, 12]) {
    for (const kind of ['quote', 'labor']) {
      await client.query(`INSERT INTO ${kind}_comments(id,${kind === 'quote' ? 'quote_id' : 'labor_fee_confirmation_id'},
        author_union_id,author_name,body) VALUES($1,$2,$3,'评论人',$4)`,
      [uuid(n + (kind === 'quote' ? 100 : 200)), uuid(n + (kind === 'quote' ? 0 : 30)), other,
        n === 11 ? '测试评论私密正文' : `正式评论${n}`])
    }
  }
  await client.query('UPDATE quotes SET deleted_at=now() WHERE id=$1', [uuid(11)])
  await client.query('UPDATE production_quotes SET deleted_at=now() WHERE id=$1', [uuid(21)])
  for (const who of [owner, other]) {
    const pages: unknown[] = []
    for (let page = 1; page <= 4; page++) {
      const response = await request(`/api/admin/logs?category=comment&limit=1&page=${page}`, who)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().total, 4)
      pages.push(...response.json().items)
    }
    assert.equal(new Set(pages.map(row => (row as { id: string }).id)).size, 4)
    const hidden = await request('/api/admin/logs?' + new URLSearchParams({ category: 'comment', q: '测试评论私密正文' }), who)
    assert.equal(hidden.json().total, 0)
    assert.deepEqual(hidden.json().items, [])
  }
})

test('approval reasons require an exact formal record and cannot expose orphan or test audit bodies', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  for (const [n, kind] of [[10, 'quote'], [11, 'quote'], [40, 'labor_fee_confirmation'], [41, 'labor_fee_confirmation'], [999, 'quote']] as const) {
    await client.query(`INSERT INTO audit_logs(id,action,entity_type,entity_id,after_value,source)
      VALUES($1,$2,$3,$4,$5,'web')`, [uuid(n + 1000), kind === 'quote' ? 'quote.return' : 'labor.return', kind, uuid(n),
      { reason: n === 10 || n === 40 ? '正式退回原因' : '测试或无法归属的私密原因' }])
  }
  for (const who of [owner, other]) {
    const response = await request('/api/admin/logs?category=approval&limit=1', who)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().total, 2)
    const searched = await request('/api/admin/logs?' + new URLSearchParams({ category: 'approval', q: '私密原因' }), who)
    assert.equal(searched.json().total, 0)
    assert.deepEqual(searched.json().items, [])
  }
})

test('operations export logs exclude the whole mixed archive including filename searches and totals for its owner', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await seedExports(client)
  await client.query("UPDATE contract_export_records SET file_name='测试混批私密文件名.xlsx' WHERE id=$1", [uuid(61)])
  await client.query('UPDATE supplier_contracts SET deleted_at=now() WHERE id=$1', [uuid(51)])
  for (const who of [owner, other]) {
    for (const page of [1, 2]) {
      const response = await request(`/api/admin/logs?category=export&limit=1&page=${page}`, who)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().total, 2)
      assert.equal(response.json().items.length, 1)
      assert.notEqual(response.json().items[0].id, uuid(61))
    }
    const searched = await request('/api/admin/logs?' + new URLSearchParams({ category: 'export', q: '测试混批' }), who)
    assert.equal(searched.json().total, 0)
  }
})

test('sync log isolation uses source record and table rather than the projected log id, and protects unresolvable business errors', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`INSERT INTO feishu_record_links(entity_type,entity_id,app_token,table_id,record_id)
    VALUES('quote',$1,'isolated-base','quote-table','recLinkedFormal'),
          ('quote',$2,'isolated-base','quote-table','recLinkedTest'),
          ('quote',$1,'isolated-base','quote-table','recBypass10'),
          ('quote',$2,'isolated-base','quote-table','recBypass11')`, [uuid(10), uuid(11)])
  const cases = [
    ['quotes', 'recBypass10', 'quote-table', 'quote.record.updated', true],
    ['quotes', 'recBypass11', 'quote-table', 'quote.record.updated', false],
    ['labor_fee_confirmations', 'recBypass10', 'isolated-table', 'labor.record.updated', true],
    ['labor_fee_confirmations', 'recBypass11', 'isolated-table', 'labor.record.updated', false],
    ['labor_fee_confirmations', 'recBypass10', 'wrong-table', 'labor.record.updated', false],
    ['quotes', 'recMissing', 'quote-table', 'quote.record.updated', false],
    ['quotes', 'recLinkedFormal', 'quote-table', 'quote.record.updated', true],
    ['quotes', 'recLinkedTest', 'quote-table', 'quote.record.updated', false],
    ['quotes', 'recLinkedFormal', 'wrong-table', 'quote.record.updated', false],
    ['users', 'recBypass11', 'people-table', 'role.record.updated', true],
    ['reference_records', 'recReference', 'reference-table', 'reference.record.updated', true],
    ['quote_pre_recognition_jobs', 'recMissing', 'pre-table', 'pre_recognition.record.updated', false],
  ] as const
  for (const [index, [table, recordId, tableId, type, visible]] of cases.entries()) {
    await client.query(`INSERT INTO feishu_sync_records(id,sync_type_id,event_name,source_table_name,local_table_name,
      event_id,table_id,record_id,job_type,feishu_record_id,last_error)
      VALUES($1,$2,'同步事件','来源',$3,$4,$5,$6,'feishu.sync','recBypass10',$7)`,
    [uuid(300 + index), type, table, `event-${index}`, tableId, recordId, visible ? '正式同步提示' : '私密测试或无法归属的错误正文'])
  }
  for (const who of [owner, other]) {
    const response = await request('/api/admin/logs?category=sync&limit=50', who)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().total, 5)
    assert.deepEqual(response.json().items.map((row: { id: string }) => row.id).sort(),
      [300, 302, 306, 309, 310].map(uuid))
    const searched = await request('/api/admin/logs?' + new URLSearchParams({ category: 'sync', q: '私密' }), who)
    assert.equal(searched.json().total, 0)
    const typed = await request('/api/admin/logs?category=sync&type=labor.record.updated&limit=1', who)
    assert.equal(typed.json().total, 1)
  }
})

test('operations role previews and missing permission cannot bypass ordinary log isolation', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await seedExports(client)
  await client.query("UPDATE auth_sessions SET acting_as_role='super_admin' WHERE union_id=$1", [other])
  const response = await request('/api/admin/logs?category=export')
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().total, 2)
  await client.query("UPDATE permission_policies SET is_published=false WHERE workspace='operations'")
  assert.equal((await request('/api/admin/logs?category=export', owner)).statusCode, 403)
})

test('a formal timeline cannot pull a test sync body through a projected log id or another business source with the same record id', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`INSERT INTO feishu_record_links(entity_type,entity_id,app_token,table_id,record_id)
    VALUES('quote',$1,'isolated-base','isolated-table','recBypass10')`, [uuid(10)])
  await client.query('UPDATE production_quotes SET payload=$1 WHERE id=$2', [{ testRecordOwnerUnionId: owner }, uuid(20)])
  for (const [n, table, recordId] of [[700, 'quotes', 'recBypass10'], [701, 'labor_fee_confirmations', 'recBypass10'], [702, 'quotes', 'recBypass11']] as const) {
    await client.query(`INSERT INTO feishu_sync_records(id,sync_type_id,event_name,source_table_name,local_table_name,
      event_id,table_id,record_id,job_type,feishu_record_id,last_error)
      VALUES($1,'quote.record.updated','事件','来源',$2,$3,'isolated-table',$4,'feishu.sync','recBypass10',$5)`,
    [uuid(n), table, `event-${n}`, recordId, n === 700 ? '正式同步提示' : '其他测试来源私密正文'])
  }
  for (const who of [owner, other]) {
    const response = await request('/api/admin/records/quote/recBypass10/timeline', who)
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().events.map((row: { id: string }) => row.id), [uuid(700)])
  }
})

test('unscoped aggregate and job alerts never expose raw bodies, search matches, unread counts or read updates in ordinary views', postgresOnly, async t => {
  const { client, pool, request } = await bypassFixture(t)
  await seedRecords(client)
  for (const who of [owner, other]) {
    for (const [index, type, entityType, record, source] of [
      [0, 'alert.aggregate.summary', 'alert_aggregate', 10, 'alert_aggregate'],
      [1, 'alert.aggregate.summary', 'quote', 10, 'alert_aggregate'],
      [2, 'sync.dead_letter', 'sync_job', 10, 'alert_aggregate'],
      [3, 'sync.dead_letter', 'unknown_business_source', 10, 'alert_aggregate'],
      [4, 'sync.dead_letter', 'quote', null, 'alert_aggregate'],
      [5, 'sync.dead_letter', 'labor_fee_confirmation', 999, 'alert_aggregate'],
    ] as const) {
      assert.ok(await writeNotification(pool, { recipientUnionId: who, notificationType: type, title: '无法逐单归属的私密汇总',
        body: '测试正文也可能混入其中', entityType, entityId: record === null ? null : uuid(record), source, dedupeKey: `unscoped:${index}` }))
    }
    assert.ok(await writeNotification(pool, { recipientUnionId: who, notificationType: 'sync.dead_letter', title: '正式单据提示',
      entityType: 'quote', entityId: uuid(10), source: 'alert_aggregate', dedupeKey: 'formal' }))
    const inbox = await request('/api/notifications', who)
    assert.equal(inbox.statusCode, 200, inbox.body)
    assert.equal(inbox.json().unreadCount, 1)
    assert.equal(inbox.json().notifications.length, 1)
    const log = await request('/api/admin/logs?' + new URLSearchParams({ category: 'notification', q: '私密汇总' }), who)
    assert.equal(log.json().total, 0)
    assert.equal((await request('/api/notifications/read-all', who, 'POST')).json().updatedCount, 1)
  }
  assert.equal((await client.query("SELECT count(*) FROM notifications WHERE dedupe_key LIKE 'unscoped:%' AND read_at IS NULL")).rows[0].count, '12')
})

test('actual aggregate generation retains notices and jobs but no recipient can send or project its unscoped private summary', postgresOnly, async t => {
  const { client, pool, config, request } = await bypassFixture(t)
  await client.query(`CREATE TEMP TABLE alert_aggregates (LIKE public.alert_aggregates INCLUDING DEFAULTS);
    DROP TABLE pg_temp.jobs;
    CREATE TEMP TABLE jobs (LIKE public.jobs INCLUDING ALL);
    DROP TABLE pg_temp.outbox_messages;
    CREATE TEMP TABLE outbox_messages (LIKE public.outbox_messages INCLUDING ALL);`)
  await client.query("UPDATE users SET name='王沈翔' WHERE feishu_union_id=$1", [other])
  await client.query(`INSERT INTO alert_aggregates(id,operation_type,feishu_table,error_code,window_started_at,window_ends_at,
    occurrence_count,first_message,last_message)
    VALUES($1,'feishu.quote.sync','quote','PrivateError',now()-interval '1 hour',now(),2,'首次测试正文','最近测试正文')`, [uuid(900)])
  await handleAlertAggregateSummary(client, uuid(900))
  const notices = (await client.query('SELECT id,recipient_union_id FROM notifications')).rows
  assert.equal(notices.length, 2)
  let externalCalls = 0
  t.mock.method(globalThis, 'fetch', async () => { externalCalls++; throw new Error('external_summary_send_forbidden') })
  config.FEISHU_ROLE_BASE_TOKEN = 'isolated-base'
  for (const notice of notices) {
    assert.equal((await request('/api/notifications', notice.recipient_union_id)).json().unreadCount, 0)
    assert.equal(await sendBusinessNotification(pool, config, notice.id), null)
    assert.equal(await projectNotificationToFeishu(pool, config, notice.id), null)
    assert.equal((await request(`/api/notifications/${notice.id}`, notice.recipient_union_id)).statusCode, 404)
  }
  for (const job of (await client.query('SELECT job_type,payload FROM jobs')).rows) {
    assert.equal(await handleNotificationJob(pool, config, job, job.payload), true)
  }
  assert.equal(externalCalls, 0)
  for (const table of ['notifications', 'jobs', 'outbox_messages']) {
    assert.equal((await client.query(`SELECT count(*) FROM ${table}`)).rows[0].count, '2')
  }
  assert.equal((await client.query("SELECT count(*) FROM notifications WHERE feishu_status='not_applicable' AND body LIKE '%测试正文%'")).rows[0].count, '2')
})

test('a historical alert with a missing entity type cannot turn an unknown SQL decision into permission to reuse its receipt', postgresOnly, async t => {
  const { client, pool, config } = await bypassFixture(t)
  await seedRecords(client)
  const id = await writeNotification(pool, { recipientUnionId: owner, notificationType: 'sync.dead_letter',
    title: '历史无法归属告警', entityId: uuid(10), source: 'alert_aggregate', deliveryChannel: 'feishu', dedupeKey: 'missing-type' })
  assert.ok(id)
  await client.query("UPDATE notifications SET entity_type=NULL,feishu_message_id='preserved-old-receipt' WHERE id=$1", [id])
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('external_alert_send_forbidden') })
  assert.equal(await sendBusinessNotification(pool, config, id), null)
  const saved = (await client.query('SELECT feishu_status,feishu_message_id FROM notifications WHERE id=$1', [id])).rows[0]
  assert.equal(saved.feishu_status, 'not_applicable')
  assert.equal(saved.feishu_message_id, 'preserved-old-receipt')
})

test('independent service health and database alerts keep their ordinary visibility and delivery eligibility without business association', postgresOnly, async t => {
  const { client, pool, config, request } = await bypassFixture(t)
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('external_health_send_forbidden') })
  for (const who of [owner, other]) {
    for (const [index, type, entityType, source, body] of [
      [0, 'service.health', 'sync_job', 'service_monitor', '服务健康检查失败'],
      [1, 'database.unavailable', 'sync_job', 'database_monitor', '数据库暂不可用'],
      [2, 'service.health', undefined, undefined, '服务连接恢复'],
    ] as const) {
      const id = await writeNotification(pool, { recipientUnionId: who, notificationType: type,
        title: '独立运行告警', body, entityType, source, deliveryChannel: 'feishu', dedupeKey: `health:${index}` })
      assert.ok(id)
      await client.query("UPDATE notifications SET feishu_message_id='preserved-health-receipt' WHERE id=$1", [id])
      assert.equal((await request(`/api/notifications/${id}`, who)).statusCode, 200)
      assert.equal(await sendBusinessNotification(pool, config, id), 'preserved-health-receipt')
      assert.notEqual((await loadNotificationProjection(pool, id)).testRecord, true)
      const saved = (await client.query('SELECT feishu_status,body FROM notifications WHERE id=$1', [id])).rows[0]
      assert.equal(saved.feishu_status, 'pending')
      assert.equal(saved.body, body)
    }
    assert.equal((await request('/api/notifications', who)).json().unreadCount, 3)
    assert.equal((await request('/api/admin/logs?' + new URLSearchParams({ category: 'notification', q: '独立运行告警' }), who)).json().total,
      who === owner ? 3 : 6)
    assert.equal((await request('/api/notifications/read-all', who, 'POST')).json().updatedCount, 3)
  }
})
