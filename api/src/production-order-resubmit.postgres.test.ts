import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { Client, Pool } from 'pg'
import { resubmitProductionOrder } from './production-order-resubmit.js'
import { productionPushTimeJoinsSql } from './production-pushed-at.js'

const isolatedDatabase = { skip: !process.env.TEST_DATABASE_URL }

async function fixture(t: TestContext) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(url.pathname))
  const schema = 'resubmit_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href }); await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  url.searchParams.set('options', '-c search_path=' + schema + ',pg_catalog')
  const db = new Pool({ connectionString: url.href, max: 4 })
  t.after(() => db.end())
  await db.query(`CREATE TABLE users(id uuid,feishu_union_id text,is_active boolean);
    CREATE TABLE roles(id uuid,code text);
    CREATE TABLE role_assignments(user_id uuid,role_id uuid,is_active boolean);
    CREATE TABLE permission_policies(workspace text,role_code text,action_key text,effect text,is_published boolean,
      field_key text,work_identity text,record_status text);
    CREATE TABLE production_orders(id uuid PRIMARY KEY,quote_id uuid,quote_version bigint,created_by uuid,
      handler_union_id text,payload jsonb,create_method text,salesperson_union_id text,sku text,order_type text,
      source_production_order_id uuid, sync_status text,workflow_status text,void_status text,remake_result text,
      cad_result text,sample_result text,shipped text,deleted_at timestamptz,created_at timestamptz DEFAULT now());
    CREATE TABLE audit_logs(id uuid DEFAULT gen_random_uuid(),actor_id uuid,acting_as_role text,action text,
      entity_type text,entity_id uuid,before_value jsonb,after_value jsonb,source text,created_at timestamptz DEFAULT now());
    CREATE TABLE production_order_requests(idempotency_key text PRIMARY KEY,quote_id uuid,owner_union_id text NOT NULL,
      request_fingerprint text NOT NULL,order_id uuid REFERENCES production_orders(id),created_at timestamptz DEFAULT now());`)
  const owner = randomUUID(), role = randomUUID()
  await db.query("INSERT INTO users VALUES($1,'owner',true);", [owner])
  await db.query("INSERT INTO roles VALUES($1,'design_dev')", [role])
  await db.query('INSERT INTO role_assignments VALUES($1,$2,true)', [owner, role])
  await db.query(`INSERT INTO permission_policies VALUES
    ('production','design_dev','workspace.access','allow',true,NULL,NULL,NULL),
    ('production','design_dev','production.order.create','allow',true,NULL,NULL,NULL)`)
  const payload = { origin: 'test', sku: '0', remark: '', orderQuantity: 0, supplier: '供应商',
    productImages: [{ asset_id: randomUUID(), name: '原图.png' }], cadImages: [{ file_token: 'cad-original' }],
    sampleImages: [{ file_token: 'sample-original' }], moldImages: [{ file_token: 'mold-original' }],
    finalConfirmationImages: [{ file_token: 'final-original' }], samplePhotosSubmittedAt: 'old',
    fields: { 业务确认CAD结果: '可生产', 业务确认样品结果: '入库发货', '业务填写（是否发货）': '已发货', 工费: 0 } }
  const snapshot = async (id: string) => (await db.query('SELECT to_jsonb(po) AS data FROM production_orders po WHERE id=$1', [id])).rows[0].data
  const makeSource = async () => {
    const id = randomUUID()
    await db.query(`INSERT INTO production_orders(id,created_by,salesperson_union_id,handler_union_id,create_method,
      workflow_status,void_status,payload,sku,order_type,cad_result,sample_result,shipped)
      VALUES($1,$2,'owner','owner','manual','已作废','作废',$3,'0','样品','可生产','入库发货','已发货')`, [id, owner, payload])
    return { id, original: await snapshot(id) }
  }
  const seedChild = async (source: string, changes: Record<string, unknown> = {}): Promise<string> => {
    const child = { id: randomUUID(), created_by: owner, salesperson_union_id: 'owner',
      handler_union_id: 'owner', create_method: 'manual', workflow_status: '待确认供应商',
      source_production_order_id: source, sync_status: 'local_only', sku: '0', order_type: '样品',
      created_at: new Date().toISOString(),
      payload: { origin: 'test', productionFlow: 'local', resubmittedFrom: source, resubmissionKey: randomUUID() },
      ...changes }
    await db.query('INSERT INTO production_orders SELECT * FROM jsonb_populate_record(NULL::production_orders, $1::jsonb)', [child])
    return child.id
  }
  const actor = { userId: owner, unionId: 'owner', grayEnabled: true }
  const count = async (table: 'production_orders' | 'audit_logs') => (await db.query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count as number
  return { db, actor, payload, makeSource, seedChild, snapshot, count }
}

test('real same-key concurrency and reopening reuse one order and preserve business data and source', isolatedDatabase, async t => {
  const { db, actor, payload, makeSource, snapshot, count } = await fixture(t)
  const { id: source, original } = await makeSource()
  const key = randomUUID()
  const results = await Promise.all(Array.from({ length: 4 }, () => resubmitProductionOrder(db, source, actor, key, true)))
  assert.equal(new Set(results.map(row => row.id)).size, 1)
  assert.equal(results.filter(row => row.created).length, 1)
  const reopened = await resubmitProductionOrder(db, source, actor, randomUUID(), true)
  assert.deepEqual(reopened, { id: results[0].id, created: false }, 'A new request key must reuse the existing effective resubmission')
  const fresh = (await db.query('SELECT * FROM production_orders WHERE id=$1', [results[0].id])).rows[0]
  assert.equal(fresh.workflow_status, '待确认供应商')
  assert.equal(fresh.handler_union_id, 'owner')
  for (const field of ['cad_result', 'sample_result', 'shipped', 'void_status', 'remake_result']) assert.equal(fresh[field], null)
  for (const field of ['sku', 'remark', 'orderQuantity', 'supplier', 'productImages', 'cadImages', 'sampleImages', 'moldImages', 'finalConfirmationImages']) assert.deepEqual(fresh.payload[field], payload[field as keyof typeof payload])
  assert.deepEqual(fresh.payload.fields, { 工费: 0 })
  assert.deepEqual(await snapshot(source), original)
  assert.equal(await count('production_orders'), 2)
  assert.equal(await count('audit_logs'), 1)
  const time = await db.query(`SELECT production_push_order.created_at FROM production_orders po ${productionPushTimeJoinsSql} WHERE po.id=$1`, [fresh.id])
  assert.ok(time.rows[0].created_at instanceof Date)
})

test('real different-key concurrency creates only one effective resubmission and one audit', isolatedDatabase, async t => {
  const { db, actor, makeSource, snapshot, count } = await fixture(t)
  const { id, original } = await makeSource()
  const results = await Promise.all(Array.from({ length: 4 }, () => resubmitProductionOrder(db, id, actor, randomUUID(), true)))
  assert.equal(new Set(results.map(row => row.id)).size, 1)
  assert.equal(results.filter(row => row.created).length, 1)
  assert.equal(await count('production_orders'), 2)
  assert.equal(await count('audit_logs'), 1)
  assert.deepEqual(await snapshot(id), original)
})

test('effective resubmissions include completed and pending-void orders and do not depend on creator', isolatedDatabase, async t => {
  const f = await fixture(t)
  for (const [label, changes] of [
    ['completed', { workflow_status: '已完成' }],
    ['pending void', { workflow_status: '待确认作废' }],
    ['legacy null state', { workflow_status: null }],
    ['different creator', { created_by: randomUUID() }],
    ['public origin', { payload: { origin: 'production_resubmission' } }],
  ] as const) {
    await t.test(label, async () => {
      const source = await f.makeSource()
      const childChanges = label === 'public origin'
        ? { payload: { ...changes.payload, productionFlow: 'local', resubmittedFrom: source.id, resubmissionKey: randomUUID() } }
        : changes
      const child = await f.seedChild(source.id, childChanges)
      const originalChild = await f.snapshot(child)
      assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, randomUUID(), true), { id: child, created: false })
      assert.deepEqual(await f.snapshot(source.id), source.original)
      assert.deepEqual(await f.snapshot(child), originalChild)
    })
  }
  assert.equal(await f.count('audit_logs'), 0)
})

test('historical same-key results take priority even when deleted, voided or returned', isolatedDatabase, async t => {
  const f = await fixture(t)
  for (const changes of [{ deleted_at: '2026-11-13T00:00:00Z' }, { void_status: '作废' }, { remake_result: '确认退货' }]) {
    await t.test(Object.keys(changes)[0], async () => {
      const source = await f.makeSource()
      const key = randomUUID()
      const historical = await f.seedChild(source.id, {
        ...changes, payload: { origin: 'test', resubmittedFrom: source.id, resubmissionKey: key },
      })
      const current = await f.seedChild(source.id)
      assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, key, true), { id: historical, created: false })
      assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, randomUUID(), true), { id: current, created: false })
      assert.deepEqual(await f.snapshot(source.id), source.original)
    })
  }
  assert.equal(await f.count('audit_logs'), 0)
})

test('only deleted, voided or confirmed-return children allow a fresh resubmission', isolatedDatabase, async t => {
  const f = await fixture(t)
  const cases = [
    { deleted_at: '2026-11-13T00:00:00Z' },
    { workflow_status: '已作废' },
    { void_status: '作废' },
    { remake_result: '确认退货' },
  ]
  for (const [label, children] of [...cases.map(change => [Object.keys(change)[0], [change]] as const), ['all terminal children', cases] as const]) {
    await t.test(label, async () => {
      const source = await f.makeSource()
      const old = await Promise.all(children.map(change => f.seedChild(source.id, change)))
      const originals = await Promise.all(old.map(f.snapshot))
      const result = await resubmitProductionOrder(f.db, source.id, f.actor, randomUUID(), true)
      assert.equal(result.created, true)
      assert.ok(!old.includes(result.id))
      assert.deepEqual(await Promise.all(old.map(f.snapshot)), originals)
      assert.deepEqual(await f.snapshot(source.id), source.original)
    })
  }
  assert.equal(await f.count('audit_logs'), 5)
})

test('price increases, sample-to-bulk and missing or mismatched resubmission markers cannot occupy the slot', isolatedDatabase, async t => {
  const f = await fixture(t)
  for (const [label, changes] of [
    ['price increase with inherited markers', { create_method: 'price_increase' }],
    ['sample-to-bulk with inherited markers', { create_method: 'sample_to_bulk' }],
    ['missing markers', { payload: { origin: 'test' } }],
    ['mismatched source marker', { payload: { resubmittedFrom: randomUUID(), resubmissionKey: randomUUID() } }],
    ['missing key', { payload: { resubmissionKey: null } }],
    ['empty key', { payload: { resubmissionKey: '' } }],
    ['wrong source link', { source_production_order_id: randomUUID() }],
  ] as const) {
    await t.test(label, async () => {
      const source = await f.makeSource()
      const childChanges = label === 'missing key' || label === 'empty key'
        ? { payload: { resubmittedFrom: source.id, ...changes.payload } } : changes
      const unrelated = await f.seedChild(source.id, childChanges)
      const original = await f.snapshot(unrelated)
      const result = await resubmitProductionOrder(f.db, source.id, f.actor, randomUUID(), true)
      assert.equal(result.created, true)
      assert.notEqual(result.id, unrelated)
      assert.deepEqual(await f.snapshot(unrelated), original)
      assert.deepEqual(await f.snapshot(source.id), source.original)
    })
  }
  assert.equal(await f.count('audit_logs'), 7)
})

test('multiple legacy effective resubmissions reuse the earliest without changing historical records', isolatedDatabase, async t => {
  const f = await fixture(t)
  const source = await f.makeSource()
  const later = await f.seedChild(source.id, { created_at: '2026-11-13T02:00:00Z' })
  const earlier = await f.seedChild(source.id, { created_at: '2026-11-13T01:00:00Z' })
  const before = await Promise.all([source.id, later, earlier].map(f.snapshot))
  assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, randomUUID(), true), { id: earlier, created: false })
  assert.deepEqual(await Promise.all([source.id, later, earlier].map(f.snapshot)), before)
  assert.equal(await f.count('audit_logs'), 0)
})

test('effective-child reuse still requires current creation permission', isolatedDatabase, async t => {
  const f = await fixture(t)
  const source = await f.makeSource()
  const child = await f.seedChild(source.id)
  const before = await Promise.all([source.id, child].map(f.snapshot))
  await f.db.query("UPDATE permission_policies SET is_published=false WHERE action_key='production.order.create'")
  await assert.rejects(resubmitProductionOrder(f.db, source.id, f.actor, randomUUID(), true), /production_order_resubmit_forbidden/)
  assert.deepEqual(await Promise.all([source.id, child].map(f.snapshot)), before)
  assert.equal(await f.count('audit_logs'), 0)
})

test('real audit failure rolls back a new generation and the same key can safely retry', isolatedDatabase, async t => {
  const f = await fixture(t)
  const source = await f.makeSource()
  const old = await f.seedChild(source.id, { void_status: '作废' })
  const before = await Promise.all([source.id, old].map(f.snapshot))
  await f.db.query(`CREATE FUNCTION reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit_failed'; END $$;
    CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_audit();`)
  const key = randomUUID()
  await assert.rejects(resubmitProductionOrder(f.db, source.id, f.actor, key, true), /audit_failed/)
  assert.equal(await f.count('production_orders'), 2)
  assert.equal(await f.count('audit_logs'), 0)
  assert.deepEqual(await Promise.all([source.id, old].map(f.snapshot)), before)
  await f.db.query('DROP TRIGGER reject_audit ON audit_logs')
  const result = await resubmitProductionOrder(f.db, source.id, f.actor, key, true)
  assert.equal(result.created, true)
  assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, key, true), { id: result.id, created: false })
  assert.equal(await f.count('production_orders'), 3)
  assert.equal(await f.count('audit_logs'), 1)
  assert.deepEqual(await Promise.all([source.id, old].map(f.snapshot)), before)
})

test('a successfully reused request replays its original result after the target becomes terminal', isolatedDatabase, async t => {
  const f = await fixture(t)
  for (const [label, sql] of [
    ['deleted', 'deleted_at=now()'],
    ['voided', "workflow_status='已作废',void_status='作废'"],
    ['returned', "remake_result='确认退货'"],
  ]) await t.test(label, async () => {
    const source = await f.makeSource()
    const firstKey = randomUUID(), reusedKey = randomUUID()
    const first = await resubmitProductionOrder(f.db, source.id, f.actor, firstKey, true)
    const beforeReuse = await f.snapshot(first.id)
    assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, reusedKey, true), { id: first.id, created: false })
    assert.deepEqual(await f.snapshot(first.id), beforeReuse, 'recording a replay result must not edit the production data')
    await f.db.query(`UPDATE production_orders SET ${sql} WHERE id=$1`, [first.id])
    const terminal = await f.snapshot(first.id)
    assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, reusedKey, true), { id: first.id, created: false })
    assert.deepEqual(await f.snapshot(first.id), terminal)
    const fresh = await resubmitProductionOrder(f.db, source.id, f.actor, randomUUID(), true)
    assert.equal(fresh.created, true)
    assert.notEqual(fresh.id, first.id)
    assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, reusedKey, true), { id: first.id, created: false })
    assert.deepEqual(await f.snapshot(source.id), source.original)
    assert.equal((await f.db.query('SELECT count(*)::int AS count FROM production_orders WHERE source_production_order_id=$1', [source.id])).rows[0].count, 2)
  })
})

test('failure to record a reused request rolls back and the same request can safely retry', isolatedDatabase, async t => {
  const f = await fixture(t)
  const source = await f.makeSource()
  const first = await resubmitProductionOrder(f.db, source.id, f.actor, randomUUID(), true)
  const before = await f.snapshot(first.id)
  const reusedKey = randomUUID()
  await f.db.query(`CREATE FUNCTION reject_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'receipt_failed'; END $$;
    CREATE TRIGGER reject_receipt BEFORE INSERT ON production_order_requests FOR EACH ROW EXECUTE FUNCTION reject_receipt();`)
  await assert.rejects(resubmitProductionOrder(f.db, source.id, f.actor, reusedKey, true), /receipt_failed/)
  assert.deepEqual(await f.snapshot(first.id), before)
  assert.deepEqual(await f.snapshot(source.id), source.original)
  assert.equal(await f.count('production_orders'), 2)
  assert.equal(await f.count('audit_logs'), 1)
  await f.db.query('DROP TRIGGER reject_receipt ON production_order_requests')
  assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, reusedKey, true), { id: first.id, created: false })
  await f.db.query('UPDATE production_orders SET deleted_at=now() WHERE id=$1', [first.id])
  assert.deepEqual(await resubmitProductionOrder(f.db, source.id, f.actor, reusedKey, true), { id: first.id, created: false })
  assert.equal(await f.count('production_orders'), 2)
  assert.equal(await f.count('audit_logs'), 1)
})
