import assert from 'node:assert/strict'
import test from 'node:test'
import { getPolicyActionKeys, getPolicyRoles } from './permission-policies.js'
import { assignPersonnelRole } from './personnel-role.js'
import { registerAdminMetricsRoutes } from './admin-metrics.js'
import { getSessionUser, registerFeishuAuth } from './feishu-auth.js'
import { getProductionSameOwnerPolicy, productionRecordAccess } from './production-same-owner-access.js'
import { bypassFixture, other, postgresOnly, seedRecords, uuid } from '../test-helpers/test-record-bypass.js'

test('revoked real administrator cannot authorize an old simulated role through either policy entry', postgresOnly, async t => {
  const { client, pool } = await bypassFixture(t)
  await client.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
  const session = { userId: uuid(2), unionId: other, actingAsRole: 'super_admin' }
  assert.deepEqual([...await getPolicyRoles(pool, session, ['operations'])], [])
  assert.deepEqual([...await getPolicyActionKeys(pool, session, 'operations')], [])
})

test('removing the administrator role clears every old simulated session in the personnel transaction', postgresOnly, async t => {
  const { client, pool } = await bypassFixture(t)
  await client.query('ALTER TABLE roles ADD COLUMN name text')
  await client.query('ALTER TABLE users ADD COLUMN default_quoter_union_id text')
  await client.query("INSERT INTO roles VALUES($1,'sales','业务员')", [uuid(4)])
  await client.query("INSERT INTO auth_sessions VALUES('second',$1,'用户',NULL,'sales',now()+interval '1 hour')", [other])
  await client.query("UPDATE auth_sessions SET acting_as_role='super_admin' WHERE union_id=$1", [other])
  await assignPersonnelRole(pool, { unionId: other, actorUserId: uuid(1), roleCodes: ['sales'] })
  assert.deepEqual((await client.query('SELECT acting_as_role FROM auth_sessions WHERE union_id=$1', [other])).rows.map(r => r.acting_as_role), [null, null])
})

test('action-key lookup independently rejects a revoked simulated role', postgresOnly, async t => {
  const { client, pool } = await bypassFixture(t)
  await client.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
  assert.deepEqual([...await getPolicyActionKeys(pool, { userId: uuid(2), actingAsRole: 'super_admin' }, 'operations')], [])
})

test('a real ordinary owner retains both responsibilities only on their own same-person production order', postgresOnly, async t => {
  const { client, pool } = await bypassFixture(t)
  await client.query("INSERT INTO roles VALUES($1,'sales')", [uuid(4)])
  await client.query('UPDATE role_assignments SET role_id=$1 WHERE user_id=$2', [uuid(4), uuid(2)])
  await client.query(`INSERT INTO permission_policies(role_code,workspace,action_key,effect)
    VALUES('sales','production','workspace.access','allow'),
      ('sales','production','production.order.edit_sales','allow'),
      ('order_follower','production','workspace.access','allow'),
      ('order_follower','production','production.order.edit_follower','allow')`)
  const session = { userId: uuid(2), unionId: other }
  const roles = await getPolicyRoles(pool, session, ['production'])
  const keys = await getPolicyActionKeys(pool, session, 'production')
  const policy = await getProductionSameOwnerPolicy(pool, session, roles, keys)
  assert.equal(policy?.role, 'order_follower')
  const mine = productionRecordAccess(roles, keys, other, other, other, policy)
  assert.equal(mine.sameOwnerAccess?.editFollowerFields, true)
  const another = productionRecordAccess(roles, keys, other, 'someone-else', 'someone-else', policy)
  assert.equal(another.sameOwnerAccess, undefined)
  assert.equal(another.actionKeys.has('production.order.edit_follower'), false)
  assert.deepEqual([...await getPolicyActionKeys(pool, { ...session, actingAsRole: 'order_follower' }, 'production')], [])
})

test('session loading rejects a simulated role without an active real administrator', postgresOnly, async t => {
  const { client, pool, config } = await bypassFixture(t)
  await client.query("UPDATE auth_sessions SET acting_as_role='super_admin' WHERE union_id=$1", [other])
  await client.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
  const session = await getSessionUser({ cookies: { bypass_session: other } } as never, config, pool)
  assert.equal(session, null)
})

test('identity response cannot advertise old simulated permissions after revocation', postgresOnly, async t => {
  const { client, pool, config, app, request } = await bypassFixture(t)
  await client.query(`ALTER TABLE auth_sessions ADD COLUMN en_name text, ADD COLUMN email text;
    ALTER TABLE roles ADD COLUMN name text;
    CREATE TEMP TABLE personnel_workspace_scopes (LIKE public.personnel_workspace_scopes INCLUDING DEFAULTS);
    CREATE TEMP TABLE data_table_grants (LIKE public.data_table_grants INCLUDING DEFAULTS);
    CREATE TEMP TABLE data_permission_managers (LIKE public.data_permission_managers INCLUDING DEFAULTS)`)
  await client.query("INSERT INTO roles VALUES($1,'sales','业务员')", [uuid(4)])
  await client.query("UPDATE auth_sessions SET acting_as_role='super_admin' WHERE union_id=$1", [other])
  await client.query('UPDATE role_assignments SET role_id=$1 WHERE user_id=$2', [uuid(4), uuid(2)])
  await registerFeishuAuth(app, config, pool)
  const response = await request('/api/auth/me')
  assert.equal(response.statusCode, 401, response.body)
  assert.doesNotMatch(response.body, /workspace.access|actingRoleCode/)
})

test('record timeline hides a job if any explicit task, notification or outbox association is private', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id)
    VALUES($1,$2,'quote.return','quote',$3)`, [uuid(800), other, uuid(11)])
  await client.query(`INSERT INTO outbox_messages(id,topic,aggregate_type,aggregate_id,payload)
    VALUES($1,'isolated','quote',$2,'{}')`, [uuid(801), uuid(11)])
  for (const [n, extra] of [[900, {}], [901, { contractId: uuid(51) }], [902, { notificationId: uuid(800) }], [903, { outboxId: uuid(801) }], [904, { contractId: uuid(999) }]] as const) {
    await client.query("INSERT INTO jobs VALUES($1,'feishu.quote.create',$2,'dead_letter',now(),$3)",
      [uuid(n), n === 900 ? '正式错误' : '不可见错误', { quoteId: uuid(10), ...extra }])
  }
  const response = await request(`/api/admin/records/quote/${uuid(10)}/timeline`)
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().events.filter((e: { kind: string }) => e.kind === 'job').map((e: { id: string }) => e.id), [uuid(900)])
  assert.doesNotMatch(response.body, /不可见错误/)
})

test('timeline external identifiers require the correct business kind and source table', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`INSERT INTO feishu_record_links(entity_type,entity_id,app_token,table_id,record_id)
    VALUES('quote',$1,'base','quote-table','recBypass10')`, [uuid(10)])
  for (const [n, type, table] of [[910, 'feishu.quote.sync', 'quote-table'], [911, 'feishu.quote.sync', 'wrong-table'], [912, 'feishu.new_quote.sync', 'isolated-table']] as const) {
    await client.query("INSERT INTO jobs VALUES($1,$2,$3,'dead_letter',now(),$4)",
      [uuid(n), type, n === 910 ? '正式来源错误' : '错误来源正文', { recordId: 'recBypass10', tableId: table }])
  }
  for (const [n, table] of [[920, 'quote-table'], [921, 'wrong-table']] as const) {
    await client.query(`INSERT INTO feishu_sync_records(id,sync_type_id,event_name,source_table_name,local_table_name,
      event_id,table_id,record_id,job_type,last_error) VALUES($1,'quote.record.updated','同步','来源','quotes',$2,$3,'recBypass10','feishu.quote.sync',$4)`,
    [uuid(n), `review-${n}`, table, n === 920 ? '正式来源错误' : '错误来源正文'])
  }
  const response = await request(`/api/admin/records/quote/${uuid(10)}/timeline`)
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().events.filter((e: { kind: string }) => ['job', 'sync'].includes(e.kind)).map((e: { id: string }) => e.id).sort(), [uuid(910), uuid(920)])
  assert.doesNotMatch(response.body, /错误来源正文/)
  const logs = await request('/api/admin/logs?category=sync')
  assert.deepEqual(logs.json().items.map((e: { id: string }) => e.id), [uuid(920)])
})

test('direct retry cannot disclose a recommendation or mutate a mixed formal and test job', postgresOnly, async t => {
  const { client, pool, app, config, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`DROP TABLE pg_temp.jobs; CREATE TEMP TABLE jobs (LIKE public.jobs INCLUDING DEFAULTS)`)
  await client.query(`INSERT INTO jobs(id,job_type,status,payload,last_error,dead_lettered_at)
    VALUES($1,'feishu.quote.sync','dead_letter',$2,'external_request_timeout',now())`,
  [uuid(950), { quoteId: uuid(10), contractId: uuid(51) }])
  await registerAdminMetricsRoutes(app, config, pool)
  const response = await request(`/api/admin/jobs/${uuid(950)}/retry`, other, 'POST')
  assert.equal(response.statusCode, 404, response.body)
  assert.doesNotMatch(response.body, /recommendation/)
  assert.equal((await client.query('SELECT status FROM jobs WHERE id=$1', [uuid(950)])).rows[0].status, 'dead_letter')
})

test('a labor timeline does not merge another formal source merely because its external number is equal', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query("UPDATE production_quotes SET feishu_record_id='recBypass10',source_table_id='second-table' WHERE id=$1", [uuid(22)])
  for (const [n, table] of [[960, 'isolated-table'], [961, 'second-table']] as const) {
    await client.query(`INSERT INTO feishu_sync_records(id,sync_type_id,event_name,source_table_name,local_table_name,
      event_id,table_id,record_id,job_type,last_error) VALUES($1,'labor.record.updated','同步','来源','labor_fee_confirmations',$2,$3,'recBypass10','feishu.new_quote.sync',$4)`,
    [uuid(n), `review-${n}`, table, n === 960 ? '本单正式错误' : '另一来源正式错误'])
  }
  const response = await request(`/api/admin/records/labor/${uuid(40)}/timeline`)
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().events.map((e: { id: string }) => e.id), [uuid(960)])
})

test('a source table link cannot authorize a different current record number in jobs, logs or timelines', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`INSERT INTO feishu_record_links(entity_type,entity_id,app_token,table_id,record_id)
    VALUES('quote',$1,'isolated-base','quote-table','recLinkedFormal')`, [uuid(10)])
  await client.query(`INSERT INTO feishu_sync_records(id,sync_type_id,event_name,source_table_name,local_table_name,
    event_id,table_id,record_id,job_type,last_error)
    VALUES($1,'quote.record.updated','同步','来源','quotes','wrong-pair','quote-table','recBypass10','feishu.quote.sync','错误来源私密正文')`, [uuid(970)])
  await client.query("INSERT INTO jobs VALUES($1,'feishu.quote.sync','错误来源私密正文','dead_letter',now(),$2)",
    [uuid(971), { recordId: 'recBypass10', tableId: 'quote-table', baseToken: 'isolated-base' }])
  for (const who of [other]) {
    const logs = await request('/api/admin/logs?category=sync', who)
    assert.equal(logs.statusCode, 200, logs.body)
    assert.equal(logs.json().total, 0)
    const timeline = await request(`/api/admin/records/quote/${uuid(10)}/timeline`, who)
    assert.equal(timeline.statusCode, 200, timeline.body)
    assert.deepEqual(timeline.json().events, [])
    assert.doesNotMatch(timeline.body, /错误来源私密正文/)
  }
})

test('an exact historical source link remains visible in both sync logs and its own record timeline', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`INSERT INTO feishu_record_links(entity_type,entity_id,app_token,table_id,record_id)
    VALUES('quote',$1,'isolated-base','quote-table','recHistoricalFormal')`, [uuid(10)])
  await client.query(`INSERT INTO feishu_sync_records(id,sync_type_id,event_name,source_table_name,local_table_name,
    event_id,table_id,record_id,job_type,last_error)
    VALUES($1,'quote.record.updated','同步','来源','quotes','history-link','quote-table','recHistoricalFormal','feishu.quote.sync','本单历史正式同步')`, [uuid(972)])
  const logs = await request('/api/admin/logs?category=sync')
  assert.equal(logs.statusCode, 200, logs.body)
  assert.deepEqual(logs.json().items.map((row: { id: string }) => row.id), [uuid(972)])
  const timeline = await request(`/api/admin/records/quote/${uuid(10)}/timeline`)
  assert.equal(timeline.statusCode, 200, timeline.body)
  assert.deepEqual(timeline.json().events.map((row: { id: string }) => row.id), [uuid(972)])
})

test('a formal record timeline protects aggregate notification bodies and retains formal and pure health notices', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  for (const [n, type, source, body] of [
    [980, 'alert.aggregate.summary', 'alert_aggregate', '受保护的汇总正文'],
    [981, 'quote.return', 'workflow', '本单正式通知'],
    [982, 'service.health', 'service_monitor', '服务健康检查失败'],
  ] as const) {
    await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id,source,body)
      VALUES($1,$2,$3,'quote',$4,$5,$6)`, [uuid(n), other, type, uuid(10), source, body])
  }
  const timeline = await request(`/api/admin/records/quote/${uuid(10)}/timeline`)
  assert.equal(timeline.statusCode, 200, timeline.body)
  assert.deepEqual(timeline.json().events.map((row: { id: string }) => row.id).sort(), [uuid(981), uuid(982)])
  assert.doesNotMatch(timeline.body, /受保护的汇总正文/)
})
