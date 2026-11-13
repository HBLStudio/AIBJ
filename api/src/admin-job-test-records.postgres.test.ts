import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { registerAdminMetricsRoutes } from './admin-metrics.js'
import { bypassFixture, other, owner, postgresOnly, seedRecords, uuid } from '../test-helpers/test-record-bypass.js'

async function jobFixture(t: TestContext) {
  const fixture = await bypassFixture(t)
  const { client, app, config, pool } = fixture
  await seedRecords(client)
  await client.query(`UPDATE production_quotes SET feishu_record_id='recBypass10',
    source_table_id='second-table',source_base_token='second-base' WHERE id=$1`, [uuid(21)])
  await client.query(`DROP TABLE pg_temp.jobs;
    CREATE TEMP TABLE jobs (LIKE public.jobs INCLUDING DEFAULTS);
    CREATE TEMP TABLE outbox_messages (LIKE public.outbox_messages INCLUDING DEFAULTS);
    CREATE TEMP TABLE inbound_events (LIKE public.inbound_events INCLUDING DEFAULTS);`)
  await client.query("UPDATE quotes SET payload='{\"origin\":\"test\"}' WHERE id=$1", [uuid(12)])
  for (const [n, type, entityType, entityId, source] of [
    [600, 'quote.return', 'quote', uuid(11), 'web'],
    [601, 'quote.return', 'quote', uuid(10), 'web'],
    [602, 'database.unavailable', 'sync_job', null, 'database_monitor'],
  ] as const) {
    await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id,source)
      VALUES($1,$2,$3,$4,$5,$6)`, [uuid(n), other, type, entityType, entityId, source])
  }
  for (const [n, type, aggregateId, payload] of [
    [700, 'production_quote', uuid(21), {}],
    [701, 'quote', uuid(10), {}],
    [702, 'quote', uuid(10), { quoteId: uuid(11) }],
  ] as const) {
    await client.query(`INSERT INTO outbox_messages(id,topic,aggregate_type,aggregate_id,payload)
      VALUES($1,'isolated.job',$2,$3,$4)`, [uuid(n), type, aggregateId, payload])
  }
  const cases = [
    ['feishu.quote.create', { quoteId: uuid(10) }],
    ['feishu.quote.create', { quoteId: uuid(11) }],
    ['feishu.quote.create', { quoteId: uuid(999) }],
    ['feishu.quote.sync', { recordId: 'recBypass10' }],
    ['feishu.quote.sync', { recordId: 'recBypass11' }],
    ['feishu.production_order.update', { orderId: uuid(31) }],
    ['feishu.new_quote.create', { productionQuoteId: uuid(21) }],
    ['feishu.labor.save-record', { laborFeeConfirmationId: uuid(41) }],
    ['feishu.contract.save-record', { contractId: uuid(51) }],
    ['feishu.quote.create', { quoteId: uuid(10), contractId: uuid(51) }],
    ['feishu.notification.quote.status', { notificationId: uuid(600) }],
    ['feishu.notification.quote.status', { notificationId: uuid(601) }],
    ['feishu.quote.create', { quoteId: uuid(10), outboxId: uuid(700) }],
    ['feishu.quote.create', { outboxId: uuid(701) }],
    ['feishu.quote.create', { quoteId: uuid(10), outboxId: uuid(702) }],
    ['feishu.quote.create', { quoteId: uuid(10), outboxId: uuid(799) }],
    ['ops.health.check', {}],
    ['ops.database.check', {}],
    ['feishu.role.sync', { recordId: 'recBypass11' }],
    ['alert.aggregate.summary', { aggregateId: uuid(800) }],
    ['feishu.new_quote.sync', { recordId: 'recBypass10', tableId: 'wrong-table' }],
    ['feishu.new_quote.sync', { recordId: 'recBypass10', tableId: 'isolated-table' }],
    ['feishu.quote.create', ['broken', 'payload']],
    ['ops.health.check', { quoteId: uuid(11) }],
    ['feishu.quote.create', { quoteId: uuid(12) }],
    ['unknown.business.task', {}],
    ['feishu.notification.service.health', { notificationId: uuid(602) }],
    ['feishu.quote.sync', { recordId: 'recBypass10', quoteId: uuid(11) }],
    ['ops.health.check', { recordId: 'recBypass11' }],
    ['feishu.new_quote.sync', { recordId: 'recBypass10' }],
  ] as const
  const visible = [0, 3, 11, 13, 16, 17, 18, 21, 24, 26]
  for (const [index, [type, payload]] of cases.entries()) {
    const error = index === 16 ? '服务健康异常' : index === 17 ? '数据库不可用'
      : visible.includes(index) ? '正式任务错误' : '测试私密错误 recPrivateTest'
    await client.query(`INSERT INTO jobs(id,job_type,status,payload,last_error,dead_lettered_at)
      VALUES($1,$2,'dead_letter',$3,$4,now())`, [uuid(1000 + index), type, JSON.stringify(payload), error])
  }
  await registerAdminMetricsRoutes(app, config, pool)
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('external_job_read_forbidden') })
  return fixture
}

test('dead-letter list excludes test and unresolved business errors before total and pagination for every ordinary administrator', postgresOnly, async t => {
  const { request, client } = await jobFixture(t)
  for (const who of [owner, other]) {
    const ids: string[] = []
    for (let page = 1; page <= 4; page++) {
      const response = await request(`/api/admin/dead-letter-jobs?limit=3&page=${page}`, who)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().total, 10)
      assert.ok(!response.body.includes('recPrivateTest'))
      ids.push(...response.json().jobs.map((row: { id: string }) => row.id))
    }
    assert.deepEqual(ids.sort(), [1000, 1003, 1011, 1013, 1016, 1017, 1018, 1021, 1024, 1026].map(uuid))
  }
  assert.equal((await client.query('SELECT count(*) FROM jobs')).rows[0].count, '30')
  assert.equal((await client.query('SELECT count(*) FROM outbox_messages')).rows[0].count, '3')
})

test('metrics hide private dead-letter error groups while retaining actual queue, database and service health totals', postgresOnly, async t => {
  const { request } = await jobFixture(t)
  for (const who of [owner, other]) {
    const response = await request('/api/admin/metrics', who)
    assert.equal(response.statusCode, 200, response.body)
    const metrics = response.json()
    assert.ok(!JSON.stringify(metrics.deadLetterGroups).includes('recPrivateTest'))
    assert.equal(metrics.deadLetterGroups.reduce((sum: number, row: { count: number }) => sum + row.count, 0), 10)
    assert.ok(metrics.deadLetterGroups.some((row: { errorSummary: string }) => row.errorSummary === '数据库不可用'))
    assert.ok(metrics.deadLetterGroups.some((row: { errorSummary: string }) => row.errorSummary === '服务健康异常'))
    assert.equal(metrics.queue.deadLetter, 30)
    assert.equal(metrics.queue.deadLetterLast24h, 30)
    assert.equal(metrics.jobs.byStatus.dead_letter, 30)
    assert.equal(metrics.outbox.byStatus.pending, 3)
  }
})

test('direct job status cannot disclose a test or unresolved business task through ids, notifications or outbox links', postgresOnly, async t => {
  const { request } = await jobFixture(t)
  for (const who of [owner, other]) {
    for (const n of [1001, 1002, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1012, 1014, 1015, 1019, 1020, 1022, 1023, 1025, 1027, 1028, 1029]) {
      const response = await request(`/api/admin/jobs/${uuid(n)}`, who)
      assert.equal(response.statusCode, 404, `${n}: ${response.body}`)
      assert.equal(response.json().error, 'job_not_found')
    }
    for (const n of [1000, 1013, 1016, 1017, 1018, 1024, 1026]) {
      const response = await request(`/api/admin/jobs/${uuid(n)}`, who)
      assert.equal(response.statusCode, 200, `${n}: ${response.body}`)
      assert.deepEqual(Object.keys(response.json()).sort(), ['jobId', 'outboxStatus', 'status'])
    }
  }
})

test('job diagnostics preserve real identity and operations permission checks without changing task state', postgresOnly, async t => {
  const { request, client } = await jobFixture(t)
  await client.query("UPDATE auth_sessions SET acting_as_role='super_admin' WHERE union_id=$1", [other])
  assert.equal((await request(`/api/admin/jobs/${uuid(1001)}`, other)).statusCode, 404)
  await client.query("UPDATE permission_policies SET is_published=false WHERE workspace='operations'")
  for (const path of ['/api/admin/metrics', '/api/admin/dead-letter-jobs', `/api/admin/jobs/${uuid(1000)}`]) {
    assert.equal((await request(path, owner)).statusCode, 403)
    assert.equal((await request(path, 'expired')).statusCode, 401)
  }
  assert.equal((await client.query("SELECT count(*) FROM jobs WHERE status='dead_letter' AND last_error IS NOT NULL")).rows[0].count, '30')
})
