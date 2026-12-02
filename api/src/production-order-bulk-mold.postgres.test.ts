import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { Client, type Pool } from 'pg'
import { applyProductionAction } from './production-order-actions.js'
import { applyProductionContractExportStatus } from './production-order-updates.js'
import { productionWorkflowSteps } from '../../shared/production-workflow-steps.js'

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
           ('super_admin', 'production', 'production.confirm_sample', 'allow', true),
           ('super_admin', 'production', 'production.confirm_mold', 'allow', true)`)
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
  assert.equal(status, needsMold ? '待提交模具影像' : needsProductImages ? '待提交样品图' : '待确认样品')
  const steps = productionWorkflowSteps(status, '大货', { createMethod: 'sample_to_bulk', needsMold: bulk.payload.needsMold, needsProductImages })
  assert.equal(steps.some(step => step.key === 'bulk-mold-media'), needsMold)
  assert.equal(steps.some(step => step.key === 'bulk-mold-review'), needsMold)
  assert.ok(steps.some(step => step.key === 'sample-media'), 'the original sample media history remains visible')
  assert.equal(steps.find(step => step.state === 'current')?.key, needsMold ? 'bulk-mold-media' : needsProductImages ? 'bulk-sample-media' : 'bulk-sample-review')
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM outbox_messages')).rows[0].n, 0)
  if (needsMold) {
    await f.db.query(`UPDATE production_orders SET workflow_status='待确认模具影像', payload=payload || $2::jsonb WHERE id=$1`, [bulk.id, { moldImages: [{ asset_id: 'current-mold', name: '版种.jpg', content_type: 'image/jpeg' }] }])
    await applyProductionAction(f.pool, bulk.id, f.actor, 'confirm_mold', {}, true)
    assert.equal((await f.db.query('SELECT workflow_status FROM production_orders WHERE id=$1', [bulk.id])).rows[0].workflow_status, needsProductImages ? '待提交样品图' : '待确认样品')
  }
  if (!needsProductImages) {
    await applyProductionAction(f.pool, bulk.id, f.actor, 'confirm_sample', { sampleResult: '入库发货' }, true)
    const handled = (await f.db.query('SELECT workflow_status, shipped, sample_returned_at FROM production_orders WHERE id=$1', [bulk.id])).rows[0]
    assert.deepEqual(handled, { workflow_status: '已完成', shipped: '已发货', sample_returned_at: null })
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
