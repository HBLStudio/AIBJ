import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Client, Pool } from 'pg'
import { resubmitProductionOrder } from './production-order-resubmit.js'
import { productionPushTimeJoinsSql } from './production-pushed-at.js'

test('real concurrent resubmission creates one fresh workflow, preserves all data and rolls audit failure back', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(url.pathname))
  const schema = 'resubmit_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href }); await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  url.searchParams.set('options', '-c search_path=' + schema)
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
      entity_type text,entity_id uuid,before_value jsonb,after_value jsonb,source text,created_at timestamptz DEFAULT now());`)
  const owner = randomUUID(), role = randomUUID(), source = randomUUID()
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
  await db.query(`INSERT INTO production_orders(id,created_by,salesperson_union_id,handler_union_id,create_method,
    workflow_status,void_status,payload,sku,order_type,cad_result,sample_result,shipped)
    VALUES($1,$2,'owner','owner','manual','已作废','作废',$3,'0','样品','可生产','入库发货','已发货')`, [source, owner, payload])
  const original = (await db.query('SELECT to_jsonb(po) AS data FROM production_orders po WHERE id=$1', [source])).rows[0].data
  const pool = db
  const actor = { userId: owner, unionId: 'owner', grayEnabled: true }
  const key = randomUUID()
  const results = await Promise.all(Array.from({ length: 4 }, () => resubmitProductionOrder(pool, source, actor, key, true)))
  assert.equal(new Set(results.map(row => row.id)).size, 1)
  assert.equal(results.filter(row => row.created).length, 1)
  const fresh = (await db.query('SELECT * FROM production_orders WHERE id=$1', [results[0].id])).rows[0]
  assert.equal(fresh.workflow_status, '待确认供应商')
  assert.equal(fresh.handler_union_id, 'owner')
  for (const field of ['cad_result', 'sample_result', 'shipped', 'void_status', 'remake_result']) assert.equal(fresh[field], null)
  for (const field of ['sku', 'remark', 'orderQuantity', 'supplier', 'productImages', 'cadImages', 'sampleImages', 'moldImages', 'finalConfirmationImages']) assert.deepEqual(fresh.payload[field], payload[field as keyof typeof payload])
  assert.deepEqual(fresh.payload.fields, { 工费: 0 })
  assert.deepEqual((await db.query('SELECT to_jsonb(po) AS data FROM production_orders po WHERE id=$1', [source])).rows[0].data, original)
  const time = await db.query(`SELECT production_push_order.created_at FROM production_orders po ${productionPushTimeJoinsSql} WHERE po.id=$1`, [fresh.id])
  assert.ok(time.rows[0].created_at instanceof Date)
  await db.query(`CREATE FUNCTION reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit_failed'; END $$;
    CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_audit();`)
  await assert.rejects(resubmitProductionOrder(pool, source, actor, randomUUID(), true), /audit_failed/)
  assert.equal((await db.query('SELECT count(*)::int AS count FROM production_orders')).rows[0].count, 2)
  assert.equal((await db.query('SELECT count(*)::int AS count FROM audit_logs')).rows[0].count, 1)
})
