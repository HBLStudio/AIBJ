import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Client } from 'pg'
import { productionHandlerEligibilitySql } from './production-handler-eligibility.js'
import { assignProductionHandler } from './production-order-assignment.js'
import { getPolicyRoles } from './permission-policies.js'

const connectionString = process.env.TEST_DATABASE_URL
test('design self assignment and follow policies execute on isolated PostgreSQL', { skip: !connectionString }, async (t) => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && /test/i.test(target.pathname))
  const client = new Client({ connectionString, statement_timeout: 10_000 })
  await client.connect()
  t.after(() => client.end())
  await client.query(`
    SET search_path TO pg_temp;
    CREATE TEMP TABLE users (id text, feishu_union_id text, name text, avatar_url text, is_active bool, gray_enabled bool);
    CREATE TEMP TABLE roles (id text, code text);
    CREATE TEMP TABLE role_assignments (user_id text, role_id text, is_active bool);
    CREATE TEMP TABLE permission_policies (workspace text, role_code text, action_key text, effect text, is_published bool,
      field_key text, work_identity text, record_status text);
    CREATE TEMP TABLE production_quotes (id text, production_order_id text, feishu_record_id text, deleted_at timestamptz, payload jsonb);
    CREATE TEMP TABLE labor_fee_confirmations (production_quote_id text, deleted_at timestamptz, snapshot jsonb);
    CREATE TEMP TABLE supplier_contracts (production_quote_id text, deleted_at timestamptz, payload jsonb);
    INSERT INTO roles VALUES ('follow', 'order_follower'), ('design', 'design_dev'), ('admin', 'super_admin'), ('quote', 'quoter');
    INSERT INTO users VALUES
      ('design', 'on-design', '设计本人', null, true, true), ('other', 'on-other', '其他设计', null, true, true),
      ('follow', 'on-follow', '跟单员', null, true, false), ('admin', 'on-admin', '管理员', null, true, true),
      ('inactive', 'on-inactive', '停用跟单', null, false, true), ('bad', 'ou_bad', '无效身份', null, true, true);
    INSERT INTO role_assignments VALUES ('design', 'design', true), ('other', 'design', true), ('follow', 'follow', true),
      ('admin', 'admin', true), ('inactive', 'follow', true), ('bad', 'follow', true);
    INSERT INTO production_quotes VALUES ('pq', 'order', null, null, '{}');
    INSERT INTO labor_fee_confirmations VALUES ('pq', null, '{}');
    INSERT INTO supplier_contracts VALUES ('pq', null, '{}');
  `)
  const candidates = async (actor: string) => (await client.query(
    `SELECT DISTINCT u.feishu_union_id FROM users u WHERE ${productionHandlerEligibilitySql('$1')} ORDER BY 1`, [actor],
  )).rows.map(row => row.feishu_union_id)
    assert.deepEqual(await candidates('on-design'), ['on-design', 'on-follow'])
  assert.deepEqual(await candidates('on-admin'), ['on-admin', 'on-follow'])
  assert.deepEqual(await candidates('on-other-actor'), ['on-follow'])
  for (const assignmentOnly of [true, false]) {
    const payload = { needsCadConfirmation: true }
    await assignProductionHandler(client as never, 'order', payload, { handlerId: 'on-design', orderType: '大货' }, assignmentOnly, 'on-design')
    for (const [table, field] of [['production_quotes', 'payload'], ['labor_fee_confirmations', 'snapshot'], ['supplier_contracts', 'payload']]) {
      const saved = (await client.query(`SELECT ${field} AS saved FROM ${table}`)).rows[0].saved
      assert.deepEqual(saved.fields.跟单员, [{ id: 'on-design', id_type: 'union_id', name: '设计本人' }])
    }
  }
  await assert.rejects(assignProductionHandler(client as never, 'order', {}, { handlerId: 'on-other' }, true, 'on-design'), { statusCode: 400 })
  await client.query("UPDATE users SET gray_enabled = false WHERE id = 'design'")
  assert.deepEqual(await candidates('on-design'), ['on-follow'])
  await assert.rejects(assignProductionHandler(client as never, 'order', {}, { handlerId: 'on-design' }, true, 'on-design'), { statusCode: 400 })
  await client.query("UPDATE users SET gray_enabled = true WHERE id = 'design'; UPDATE role_assignments SET is_active = false WHERE user_id = 'design'")
  assert.deepEqual(await candidates('on-design'), ['on-follow'])
  await client.query("UPDATE role_assignments SET is_active = true WHERE user_id = 'design'")
  await assignProductionHandler(client as never, 'order', {}, { handlerId: null }, true, 'on-design')
  assert.deepEqual((await client.query('SELECT payload FROM production_quotes')).rows[0].payload.fields.跟单员, [])

  // The prior mold migration leaves an unpublished grant; this migration must restore it without dropping a deny.
  await client.query(`INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published) VALUES
    ('production', 'design_dev', 'production.submit_mold_photos', 'allow', false),
    ('production', 'design_dev', 'production.submit_cad', 'deny', true)`)
  const migration = await readFile(new URL('../../db/migrations/123_design_developer_production_following.sql', import.meta.url), 'utf8')
  await client.query(migration)
  await client.query(migration)
  const count = await client.query("SELECT COUNT(*)::int AS count FROM permission_policies WHERE effect = 'allow' AND is_published")
  assert.equal(count.rows[0].count, 8)
  const session = { userId: 'design', unionId: 'on-design' }
  assert.deepEqual([...await getPolicyRoles(client as never, session, ['production'], 'production.submit_mold_photos')], ['design_dev'])
  assert.deepEqual([...await getPolicyRoles(client as never, session, ['production'], 'production.submit_cad')], [])
  assert.deepEqual([...await getPolicyRoles(client as never, { ...session, actingAsRole: 'design_dev' }, ['production'], 'production.submit_cad')], [])
  assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM permission_policies WHERE effect = 'deny' AND is_published")).rows[0].count, 1)
})
