import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client, type Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import ExcelJS from 'exceljs'
import { loadConfig } from '../../shared/config.js'
import { applyProductionAction } from './production-order-actions.js'
import { applyProductionContractExportStatus } from './production-order-updates.js'
import { productionWorkflowSteps } from '../../shared/production-workflow-steps.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { registerProductionCustomExportRoutes } from './production-custom-export.js'

const runnerUrl = process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined
const connectionString = process.env.TEST_DATABASE_URL ?? runnerUrl
const isolated = { skip: !connectionString }

async function fixture(t: TestContext) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) && (/test/i.test(target.pathname) || /^\/aibj_ci_[0-9a-f]{16}$/.test(target.pathname)))
  const db = new Client({ connectionString, statement_timeout: 10000 })
  await db.connect()
  t.after(() => db.end())
  await db.query('SET search_path TO pg_temp')
  for (const table of [
    'users', 'roles', 'role_assignments', 'personnel_workspace_scopes', 'permission_policies',
    'quotes', 'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts',
    'audit_logs', 'production_order_comments', 'outbox_messages', 'jobs',
  ]) await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL)`)
  const user = randomUUID(), role = randomUUID(), source = randomUUID()
  await db.query("INSERT INTO users (id, feishu_union_id, name, is_active) VALUES ($1, 'bulk-sales', '测试业务员', true)", [user])
  await db.query("INSERT INTO roles (id, code, name) VALUES ($1, 'super_admin', '超级管理员')", [role])
  await db.query('INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $2, true)', [user, role])
  await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('super_admin', 'production', 'workspace.access', 'allow', true),
           ('super_admin', 'production', 'production.submit_sample_photos', 'allow', true),
           ('super_admin', 'production', 'production.confirm_sample', 'allow', true),
           ('super_admin', 'production', 'production.confirm_mold', 'allow', true),
           ('super_admin', 'production', 'production.confirm_remake', 'allow', true),
           ('super_admin', 'production', 'production.mark_shipped', 'allow', true)`)
  const payload = { origin: 'test', productionFlow: 'local', needsMold: true, needsProductImages: true, sku: '0', orderQuantity: 1,
    remark: '', productImages: [{ asset_id: 'original-product' }],
    moldImages: [{ asset_id: 'old-mold' }], moldConfirmedAt: '2026-11-16T00:00:00Z',
    fields: { 模具影像: [{ file_token: 'old-mold' }], 样品实物图: [{ file_token: 'old-sample' }] } }
  await db.query(`INSERT INTO production_orders
    (id, created_by, salesperson_union_id, handler_union_id, create_method, order_type, cad_result, workflow_status, payload, sync_status)
    VALUES ($1, $2, 'bulk-sales', 'bulk-follower', 'manual', '样品', '可生产', '待确认样品', $3, 'synced')`, [source, user, payload])
  let queued = Promise.resolve()
  const query = (sql: string, params?: unknown[]) => {
    const next = queued.then(() => db.query(sql, params))
    queued = next.then(() => undefined, () => undefined)
    return next
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool
  return { db, pool, source, payload, actor: { userId: user, unionId: 'bulk-sales' } }
}

for (const needsMold of [true, false]) for (const needsProductImages of [true, false]) test(`saved conversion choices mold=${needsMold}, product images=${needsProductImages} control real contract handoff and bulk timeline`, isolated, async t => {
  const f = await fixture(t)
  const result = await applyProductionAction(f.pool, f.source, f.actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold, needsProductImages }, true)
  const bulk = (await f.db.query('SELECT * FROM production_orders WHERE id=$1', [result.copiedOrderId])).rows[0]
  assert.equal(bulk.workflow_status, '待确认供应商')
  assert.equal(bulk.payload.needsMold, needsMold)
  assert.equal(bulk.payload.needsProductImages, needsProductImages)
  assert.deepEqual(bulk.payload.fields, { 模具影像: [], 样品实物图: [] })
  assert.equal(bulk.payload.moldConfirmedAt, undefined)
  const source = (await f.db.query('SELECT * FROM production_orders WHERE id=$1', [f.source])).rows[0]
  assert.equal(source.workflow_status, '已完成')
  assert.deepEqual(source.payload, f.payload)
  await applyProductionContractExportStatus(f.db, bulk.id)
  const status = (await f.db.query('SELECT workflow_status FROM production_orders WHERE id=$1', [bulk.id])).rows[0].workflow_status
  assert.equal(status, needsMold ? '待提交模具影像' : '待提交样品图')
  const steps = productionWorkflowSteps(status, '大货', { createMethod: 'sample_to_bulk', needsMold: bulk.payload.needsMold, needsProductImages })
  assert.equal(steps.some(step => step.key === 'bulk-mold-media'), needsMold)
  assert.equal(steps.some(step => step.key === 'bulk-mold-review'), needsMold)
  assert.ok(steps.some(step => step.key === 'sample-media'), 'the original sample media history remains visible')
  assert.equal(steps.find(step => step.state === 'current')?.key, needsMold ? 'bulk-mold-media' : 'bulk-sample-media')
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM outbox_messages')).rows[0].n, 0)
  if (needsMold) {
    await f.db.query(`UPDATE production_orders SET workflow_status='待确认模具影像', payload=payload || $2::jsonb WHERE id=$1`, [bulk.id, { moldImages: [{ asset_id: 'current-mold', name: '版种.jpg', content_type: 'image/jpeg' }] }])
    await applyProductionAction(f.pool, bulk.id, f.actor, 'confirm_mold', {}, true)
    assert.equal((await f.db.query('SELECT workflow_status FROM production_orders WHERE id=$1', [bulk.id])).rows[0].workflow_status, '待提交样品图')
  }
  if (!needsProductImages) {
    await applyProductionAction(f.pool, bulk.id, f.actor, 'submit_sample_photos', { isMobileRequest: false }, true)
    const handled = (await f.db.query('SELECT workflow_status, shipped, sample_result, sample_returned_at FROM production_orders WHERE id=$1', [bulk.id])).rows[0]
    assert.deepEqual(handled, { workflow_status: '已完成', shipped: '已发货', sample_result: '入库发货', sample_returned_at: null })
  }
})

test('real rejected conversion keeps the source and creates no order, audit or outbound work', isolated, async t => {
  const f = await fixture(t)
  await assert.rejects(applyProductionAction(f.pool, f.source, f.actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsProductImages: true }, true),
    { message: 'production_order_needs_mold_required', statusCode: 400 })
  assert.deepEqual((await f.db.query('SELECT payload, workflow_status FROM production_orders WHERE id=$1', [f.source])).rows[0],
    { payload: f.payload, workflow_status: '待确认样品' })
  for (const [table, expected] of [['production_orders', 1], ['audit_logs', 0], ['outbox_messages', 0], ['jobs', 0]] as const) {
    assert.equal((await f.db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, expected)
  }
})

test('real bulk insert failure rolls back the sample and new order together', isolated, async t => {
  const f = await fixture(t)
  await f.db.query(`CREATE FUNCTION pg_temp.reject_bulk_copy() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.create_method = 'sample_to_bulk' THEN RAISE EXCEPTION 'bulk_copy_rejected'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER reject_bulk_copy BEFORE INSERT ON production_orders FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_bulk_copy()`)
  await assert.rejects(applyProductionAction(f.pool, f.source, f.actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold: true, needsProductImages: false }, true),
    /bulk_copy_rejected/)
  assert.deepEqual((await f.db.query('SELECT payload, workflow_status FROM production_orders WHERE id=$1', [f.source])).rows[0],
    { payload: f.payload, workflow_status: '待确认样品' })
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM production_orders')).rows[0].n, 1)
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n, 0)
})

test('shipment can only finish product review and rejected shipment leaves no changes', isolated, async t => {
  const f = await fixture(t)
  for (const status of ['待指派跟单员', '待确认供应商', '工费确认中', '待合同下单', '待提交样品图', '待重新做判断']) {
    await f.db.query('UPDATE production_orders SET workflow_status=$2 WHERE id=$1', [f.source, status])
    await assert.rejects(applyProductionAction(f.pool, f.source, f.actor, 'mark_shipped', { shipped: '已发货' }, true), { statusCode: 409 })
    assert.deepEqual((await f.db.query('SELECT workflow_status, shipped FROM production_orders WHERE id=$1', [f.source])).rows[0], { workflow_status: status, shipped: null })
  }
  await f.db.query("UPDATE production_orders SET workflow_status='待合同下单', payload=payload || '{\"needsProductImages\":false}'::jsonb WHERE id=$1", [f.source])
  await applyProductionContractExportStatus(f.db, f.source)
  assert.equal((await f.db.query('SELECT workflow_status FROM production_orders WHERE id=$1', [f.source])).rows[0].workflow_status, '待提交样品图')
  await applyProductionAction(f.pool, f.source, f.actor, 'submit_sample_photos', { isMobileRequest: false }, true)
  assert.deepEqual((await f.db.query('SELECT workflow_status, sample_result, shipped FROM production_orders WHERE id=$1', [f.source])).rows[0], { workflow_status: '已完成', sample_result: '入库发货', shipped: '已发货' })
  await f.db.query("UPDATE production_orders SET workflow_status='待确认样品', sample_result=NULL, shipped=NULL WHERE id=$1", [f.source])
  await assert.rejects(applyProductionAction(f.pool, f.source, f.actor, 'mark_shipped', { shipped: '未发货' }, true), { statusCode: 400 })
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n, 1)
  await applyProductionAction(f.pool, f.source, f.actor, 'mark_shipped', { shipped: '已发货' }, true)
  assert.deepEqual((await f.db.query('SELECT workflow_status, shipped FROM production_orders WHERE id=$1', [f.source])).rows[0], { workflow_status: '已完成', shipped: '已发货' })
})

test('return requires a reason before changing status, comments or audit', isolated, async t => {
  const f = await fixture(t)
  await applyProductionAction(f.pool, f.source, f.actor, 'confirm_sample', { sampleResult: '重新做' }, true)
  for (const reason of [undefined, '  ']) {
    await assert.rejects(applyProductionAction(f.pool, f.source, f.actor, 'confirm_remake', { remakeResult: '确认退货', reason }, true), { message: 'production_order_reason_required', statusCode: 400 })
  }
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n, 1)
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM production_order_comments')).rows[0].n, 0)
  assert.deepEqual((await f.db.query('SELECT workflow_status, remake_result FROM production_orders WHERE id=$1', [f.source])).rows[0], { workflow_status: '待重新做判断', remake_result: null })
  await applyProductionAction(f.pool, f.source, f.actor, 'confirm_remake', { remakeResult: '确认退货', reason: '供应商无法重做' }, true)
  assert.deepEqual((await f.db.query('SELECT workflow_status, remake_result FROM production_orders WHERE id=$1', [f.source])).rows[0], { workflow_status: '已作废', remake_result: '确认退货' })
  assert.equal((await f.db.query('SELECT body FROM production_order_comments')).rows[0].body, '供应商无法重做')
})

test('direct sample rework reuses the same order and respects the saved media requirement', isolated, async t => {
  for (const needsProductImages of [true, false]) {
    const f = await fixture(t)
    await f.db.query('UPDATE production_orders SET payload=payload || $2::jsonb WHERE id=$1', [f.source, { needsProductImages }])
    await applyProductionAction(f.pool, f.source, f.actor, 'confirm_sample', { sampleResult: '重新做' }, true)
    await applyProductionAction(f.pool, f.source, f.actor, 'confirm_remake', { remakeResult: '可以重新提供样品' }, true)
    const current = await f.db.query('SELECT id, workflow_status, sample_result, void_status FROM production_orders')
    assert.deepEqual(current.rows, [{ id: f.source, workflow_status: '待提交样品图', sample_result: null, void_status: null }])
    const submit = applyProductionAction(f.pool, f.source, f.actor, 'submit_sample_photos', { isMobileRequest: false }, true)
    if (needsProductImages) {
      await assert.rejects(submit, { statusCode: 403 })
    } else {
      assert.equal((await submit).workflow_status, '已完成')
    }
  }
})

test('assigned follower restores a returned sample in place and submits fresh media for business review', isolated, async t => {
  const f = await fixture(t)
  const follower = { userId: randomUUID(), unionId: 'bulk-follower' }
  const other = { userId: randomUUID(), unionId: 'other-follower' }
  const role = randomUUID()
  await f.db.query(`INSERT INTO users (id, feishu_union_id, name, is_active) VALUES ($1, $2, '本单跟单员', true), ($3, $4, '其他跟单员', true)`,
    [follower.userId, follower.unionId, other.userId, other.unionId])
  await f.db.query("INSERT INTO roles (id, code, name) VALUES ($1, 'order_follower', '跟单员')", [role])
  await f.db.query('INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $3, true), ($2, $3, true)', [follower.userId, other.userId, role])
  await f.db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('order_follower', 'production', 'workspace.access', 'allow', true),
           ('order_follower', 'production', 'production.confirm_remake', 'allow', true),
           ('order_follower', 'production', 'production.order.edit_follower', 'allow', true),
           ('order_follower', 'production', 'production.submit_sample_photos', 'allow', true)`)
  for (const table of ['auth_sessions', 'business_record_ids', 'system_settings', 'file_assets', 'production_order_state_changes']) {
    await f.db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  await f.db.query(`INSERT INTO auth_sessions (id, union_id, name, expires_at)
    VALUES ('follow-session', $1, '本单跟单员', clock_timestamp() + INTERVAL '5 minutes'),
           ('sales-session', $2, '本单业务员', clock_timestamp() + INTERVAL '5 minutes')`, [follower.unionId, f.actor.unionId])
  const salesRole = randomUUID()
  await f.db.query("INSERT INTO roles (id, code, name) VALUES ($1, 'sales', '业务员')", [salesRole])
  await f.db.query('UPDATE role_assignments SET role_id = $2 WHERE user_id = $1', [f.actor.userId, salesRole])
  await f.db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('sales', 'production', 'workspace.access', 'allow', true),
           ('sales', 'production', 'production.confirm_sample', 'allow', true)`)
  const quoteId = randomUUID()
  await f.db.query("INSERT INTO production_quotes (id, source_base_token, source_table_id, production_order_id, contract_status) VALUES ($1, 'test-base', 'test-table', $2, '已下发')", [quoteId, f.source])
  const { rows: [contract] } = await f.db.query("INSERT INTO supplier_contracts (production_quote_id, status, supplier_name) VALUES ($1, '已下发', '验收供应商') RETURNING *", [quoteId])
  await applyProductionAction(f.pool, f.source, f.actor, 'confirm_sample', { sampleResult: '重新做' }, true)
  await applyProductionAction(f.pool, f.source, follower, 'confirm_remake', { remakeResult: '确认退货', reason: '原先确认退货' }, true)

  const app = Fastify()
  t.after(() => app.close())
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'aibj-sample-remake-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true', BUSINESS_DATA_DIR: dataDir })
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionWorkspaceRoutes(app, config, f.pool)
  await registerProductionOrderSaveRoute(app, config, f.pool)
  const endpoint = '/api/production-workspace'
  const headers = { cookie: 'test_session=follow-session' }
  const detail = async () => {
    const response = await app.inject({ method: 'GET', url: endpoint + '/' + f.source, headers })
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  const view = async (name: string) => {
    const response = await app.inject({ method: 'GET', url: endpoint + '?idsOnly=true&view=' + name, headers })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().ids
  }
  const post = (payload: Record<string, unknown>, mobile = false) => app.inject({ method: 'POST', url: endpoint + '/' + f.source + '/actions', headers: { ...headers, ...(mobile ? { 'x-aibj-mobile-production': '1' } : {}) }, payload })
  assert.deepEqual(await view('returned'), [f.source])
  assert.deepEqual(await view('void'), [])
  assert.deepEqual((await detail()).actions, ['confirm_remake'])
  const restore = { action: 'confirm_remake', remakeResult: '恢复返工', reason: '样品已返电镀并加LOGO' }
  await assert.rejects(applyProductionAction(f.pool, f.source, other, 'confirm_remake', restore, true), { statusCode: 404 })
  assert.equal((await post({ ...restore, reason: ' ' })).statusCode, 400)
  assert.equal((await post({ action: 'confirm_remake', remakeResult: '可以重新提供样品' })).statusCode, 409)
  const batch = await app.inject({ method: 'POST', url: endpoint + '/batch', headers, payload: { ids: [f.source], ...restore } })
  assert.equal(batch.statusCode, 403, batch.body)
  await f.db.query('UPDATE production_orders SET void_confirmed_at=now() WHERE id=$1', [f.source])
  assert.equal((await post(restore)).statusCode, 409)
  assert.deepEqual((await detail()).actions, [])
  await f.db.query('UPDATE production_orders SET void_confirmed_at=NULL WHERE id=$1', [f.source])
  const response = await post(restore)
  assert.equal(response.statusCode, 200, response.body)
  assert.equal((await post(restore)).statusCode, 409)
  const reopened = await detail()
  assert.equal(reopened.status, '待提交样品图')
  assert.equal(reopened.voided, false)
  assert.deepEqual(reopened.sampleImages, [])
  assert.ok(reopened.actions.includes('submit_sample_photos'))
  assert.ok(reopened.workflowEvents.some((event: { remakeResult?: string }) => event.remakeResult === '确认退货'))
  assert.ok(reopened.workflowEvents.some((event: { action: string }) => event.action === 'production_order.confirm_remake:恢复返工'))
  assert.deepEqual(await view('returned'), [])
  assert.deepEqual(await view('product_media'), [f.source])
  assert.equal((await post({ action: 'submit_sample_photos' })).statusCode, 403)
  assert.equal((await post({ action: 'submit_sample_photos' }, true)).statusCode, 400)
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jryIAAAAASUVORK5CYII=', 'base64')
  const boundary = 'sample-remake-regression'
  const upload = await app.inject({
    method: 'PATCH', url: endpoint + '/' + f.source,
    headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}`, 'x-aibj-mobile-production': '1' },
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="sampleImages"; filename="remade.png"\r\nContent-Type: image/png\r\n\r\n`),
      photo, Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  })
  assert.equal(upload.statusCode, 200, upload.body)
  assert.deepEqual((await detail()).sampleImages.map((image: { name: string }) => image.name), ['remade.png'])
  const { rows: [asset] } = await f.db.query('SELECT storage_path FROM file_assets WHERE original_name=$1', ['remade.png'])
  assert.deepEqual(await readFile(path.join(dataDir, asset.storage_path)), photo)
  const submitted = await post({ action: 'submit_sample_photos' }, true)
  assert.equal(submitted.statusCode, 200, submitted.body)
  assert.equal((await detail()).status, '待确认样品')
  const confirmed = await app.inject({ method: 'POST', url: endpoint + '/' + f.source + '/actions',
    headers: { cookie: 'test_session=sales-session' }, payload: { action: 'confirm_sample', sampleResult: '入库发货' } })
  assert.equal(confirmed.statusCode, 200, confirmed.body)
  assert.equal((await detail()).outcome, '入库发货')
  const history = await f.db.query("SELECT before_value FROM audit_logs WHERE action='production_order.confirm_sample' AND after_value->>'sample_result'='重新做'")
  assert.deepEqual(history.rows[0].before_value.fields.样品实物图, f.payload.fields.样品实物图)
  assert.deepEqual((await f.db.query('SELECT * FROM supplier_contracts')).rows, [contract])
  assert.deepEqual((await f.db.query('SELECT body FROM production_order_comments ORDER BY created_at')).rows.map(row => row.body), ['原先确认退货', restore.reason])
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM production_orders')).rows[0].n, 1)
})

test('real lists, selection and Excel separate converted and bead completion from actual shipment', isolated, async t => {
  const f = await fixture(t)
  await f.db.query(`UPDATE production_orders SET workflow_status='待确认样品' WHERE id=$1`, [f.source])
  const conversion = await applyProductionAction(f.pool, f.source, f.actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold: false, needsProductImages: false }, true)
  await applyProductionContractExportStatus(f.db, conversion.copiedOrderId)
  await applyProductionAction(f.pool, conversion.copiedOrderId!, f.actor, 'submit_sample_photos', { isMobileRequest: false }, true)

  const beadId = randomUUID(), issuedBulkId = randomUUID(), returnedId = randomUUID()
  await f.db.query(`INSERT INTO production_orders (id, created_by, create_method, order_type, workflow_status, feishu_record_id, remake_result, payload)
    VALUES ($1, $4, 'manual', '串珠款', '已完成', NULL, NULL, '{"followerSku":"0"}'),
           ($2, $4, 'manual', '大货', '待提交样品图', 'issued-only', NULL, '{}'),
           ($3, $4, 'manual', '样品', '已作废', NULL, '确认退货', '{}')`, [beadId, issuedBulkId, returnedId, f.actor.userId])
  await f.db.query(`INSERT INTO production_quotes (production_record_id, source_base_token, source_table_id, contract_status, payload)
    VALUES ('issued-only', 'test-base', 'test-table', '已下发', '{}')`)
  for (const table of ['auth_sessions', 'business_record_ids', 'system_settings']) {
    await f.db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  await f.db.query(`INSERT INTO auth_sessions (id, union_id, name, expires_at)
    VALUES ('flow-session', $1, '测试业务员', clock_timestamp() + INTERVAL '5 minutes')`, [f.actor.unionId])
  const salesRole = randomUUID()
  await f.db.query("INSERT INTO roles (id, code, name) VALUES ($1, 'sales', '业务员')", [salesRole])
  await f.db.query('INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $2, true)', [f.actor.userId, salesRole])
  await f.db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('sales', 'production', 'workspace.access', 'allow', true)`)
  const app = Fastify()
  t.after(() => app.close())
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'false' })
  await app.register(cookie)
  await registerProductionListRoutes(app, config, f.pool)
  await registerProductionCustomExportRoutes(app, config, f.pool)
  const endpoint = '/api/production-workspace'
  const headers = { cookie: 'test_session=flow-session' }
  const list = async (query: string) => {
    const response = await app.inject({ method: 'GET', url: `${endpoint}?${query}`, headers })
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  const completed = [f.source, conversion.copiedOrderId!, beadId]
  const all = await list('view=all')
  const outcome = new Map(all.records.map((row: { id: string; status: string; outcome: string | null }) => [row.id, row.outcome ?? row.status]))
  assert.deepEqual([...outcome.entries()].sort(), [[f.source, '已转大货'], [conversion.copiedOrderId!, '入库发货'], [beadId, '流程完成'], [issuedBulkId, '待提交样品图'], [returnedId, '退货']].sort())
  assert.equal(all.summary.done, 3)
  assert.equal(all.summary.inbound, 1)
  assert.equal(all.summary.returned, 1)
  assert.equal((await list('view=done')).total, 3)
  assert.deepEqual((await list('view=inbound&idsOnly=true')).ids, [conversion.copiedOrderId])
  const filters = `columnFilters=${encodeURIComponent(JSON.stringify([{ field: 'status', values: ['已完成'] }]))}`
  const picked: string[] = []
  let cursor: string | null = null
  do {
    const page = await list(`${filters}&idsOnly=true&idsPageSize=1${cursor ? `&afterId=${cursor}` : ''}`)
    assert.equal(page.total, 3)
    picked.push(...page.ids)
    cursor = page.nextAfterId
  } while (cursor && picked.length <= completed.length)
  assert.deepEqual(picked.sort(), [...completed].sort())

  const exportResponse = await app.inject({ method: 'POST', url: `${endpoint}/custom-export`, headers, payload: { recordIds: [...completed, returnedId], fields: ['status'] } })
  assert.equal(exportResponse.statusCode, 200, exportResponse.body)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(exportResponse.rawPayload as never)
  const sheet = workbook.getWorksheet('生产单')!
  assert.deepEqual(Array.from({ length: 5 }, (_, index) => sheet.getCell(index + 1, 1).value), ['状态', '已转大货', '入库发货', '流程完成', '退货'])
})
