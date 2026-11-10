import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Client } from 'pg'
import { productionTodoSql } from '../api/src/production-order-list-query.js'
import { revertProductionContractExportStatus, revertProductionContractIssueStatus } from '../api/src/production-order-updates.js'
import { PRODUCTION_WORKFLOW_STATUSES } from '../shared/production-order-workflow.js'

const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
const passed: string[] = []
const statusMigration = await readFile('db/migrations/120_production_mold_confirmation_status.sql', 'utf8')
const policyMigration = await readFile('db/migrations/121_production_mold_follower_policy.sql', 'utf8')
try {
  await client.connect()
  await client.query('BEGIN')
  await client.query('SET LOCAL search_path TO pg_temp, pg_catalog')
  await client.query("SET LOCAL statement_timeout = '10s'")
  await client.query("SET LOCAL lock_timeout = '2s'")
  await client.query(`CREATE TEMP TABLE production_orders (
    id text PRIMARY KEY, feishu_record_id text, workflow_status text, payload jsonb,
    handler_union_id text, salesperson_union_id text, create_method text,
    cad_result text, deleted_at timestamptz, order_type text) ON COMMIT DROP`)
  await client.query(`CREATE TEMP TABLE permission_policies (
    workspace text, role_code text, action_key text, effect text, is_published boolean,
    work_identity text, record_status text, field_key text) ON COMMIT DROP`)
  for (const table of ['production_orders', 'permission_policies']) {
    assert.equal((await client.query("SELECT relnamespace = pg_my_temp_schema() AS temporary FROM pg_class WHERE oid = $1::regclass", [table])).rows[0]?.temporary, true)
  }
  await client.query(await readFile('db/migrations/112_production_mold_media_status.sql', 'utf8'))
  await client.query(`INSERT INTO production_orders
    (id, workflow_status, payload, handler_union_id, salesperson_union_id, create_method, order_type)
    VALUES ('pending', '待提交模具影像', '{"moldImages":[{"name":"saved.jpg"}]}', 'original-follower', 'sales', 'manual', '大货')`)
  const before = (await client.query("SELECT * FROM production_orders WHERE id = 'pending'")).rows[0]
  await client.query(statusMigration)
  assert.deepEqual((await client.query("SELECT * FROM production_orders WHERE id = 'pending'")).rows[0], before)
  passed.push('state migration preserves pending records, original follower and attachments')
  for (const workflow of PRODUCTION_WORKFLOW_STATUSES) {
    await client.query("INSERT INTO production_orders (id, workflow_status, payload) VALUES ($1, $1, '{}')", [workflow])
  }
  passed.push('database accepts all workflow states including separate mold confirmation')
  await client.query('SAVEPOINT invalid_status')
  await assert.rejects(client.query("UPDATE production_orders SET workflow_status = 'invalid' WHERE id = 'pending'"), { code: '23514' })
  await client.query('ROLLBACK TO SAVEPOINT invalid_status')
  passed.push('unknown workflow remains rejected')
  await client.query(`INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
    VALUES ('production', 'sales', 'production.submit_mold_photos', 'allow', true),
      ('production', 'design_dev', 'production.submit_mold_photos', 'allow', true),
      ('production', 'quoter', 'production.submit_mold_photos', 'allow', true),
      ('production', 'super_admin', 'production.submit_mold_photos', 'allow', true)`)
  await client.query(policyMigration)
  const grants = (await client.query(`SELECT role_code, action_key FROM permission_policies WHERE is_published AND effect = 'allow' ORDER BY role_code, action_key`)).rows
  assert.deepEqual(grants, [
    { role_code: 'design_dev', action_key: 'production.confirm_mold' },
    { role_code: 'order_follower', action_key: 'production.submit_mold_photos' },
    { role_code: 'quoter', action_key: 'production.confirm_mold' },
    { role_code: 'sales', action_key: 'production.confirm_mold' },
    { role_code: 'super_admin', action_key: 'production.confirm_mold' },
    { role_code: 'super_admin', action_key: 'production.submit_mold_photos' },
  ])
  passed.push('mold upload grants move from owner roles to follower; owner roles receive separate confirmation')
  await client.query(statusMigration)
  await client.query(policyMigration)
  assert.deepEqual((await client.query(`SELECT role_code, action_key FROM permission_policies WHERE is_published AND effect = 'allow' ORDER BY role_code, action_key`)).rows, grants)
  assert.deepEqual((await client.query("SELECT * FROM production_orders WHERE id = 'pending'")).rows[0], before)
  passed.push('both migrations can be replayed without duplicating grants or altering orders')

  for (const [id, status, handler, salesperson] of [
    ['follower-mold', '待提交模具影像', 'me', 'other'],
    ['sales-mold', '待提交模具影像', 'other', 'me'],
    ['sales-review', '待确认模具影像', 'other', 'me'],
    ['follower-review', '待确认模具影像', 'me', 'other'],
  ]) {
    await client.query(`INSERT INTO production_orders (id, workflow_status, payload, handler_union_id, salesperson_union_id, create_method, order_type)
      VALUES ($1, $2, '{}', $3, $4, 'manual', '大货')`, [id, status, handler, salesperson])
  }
  for (const [sales, follower, expected] of [
    [true, true, ['follower-mold', 'sales-review']],
    [true, false, ['sales-review']],
    [false, true, ['follower-mold']],
  ] as const) {
    const actual = await client.query(`SELECT id FROM production_orders po WHERE ${productionTodoSql(sales, follower, 'po', '$1')} ORDER BY id`, ['me'])
    assert.deepEqual(actual.rows.map(({ id }) => id), expected)
    passed.push(`actual task query respects each role's owner: sales=${sales}, follower=${follower}`)
  }
  for (const [name, revert, expected] of [
    ['contract withdrawal', revertProductionContractIssueStatus, '待合同下单'],
    ['contract reset', revertProductionContractExportStatus, '工费确认中'],
  ] as const) {
    await client.query("UPDATE production_orders SET workflow_status = '待确认模具影像' WHERE id = 'pending'")
    await revert(client, 'pending')
    assert.equal((await client.query("SELECT workflow_status FROM production_orders WHERE id = 'pending'")).rows[0]?.workflow_status, expected)
    passed.push(`${name} moves a mold review back to its valid contract stage`)
  }
  console.log(JSON.stringify({ ok: true, cases: passed.length, passed, scope: 'temporary tables only; transaction rolled back' }, null, 2))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end()
}
