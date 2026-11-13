import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { getDataTablePermissions } from './data-table-permissions.js'
import { registerDataTablePermissionRoutes } from './data-table-permission-routes.js'
import { supplierRosterNoticeVisibleSql } from './supplier-roster-sales-policy.js'
import { summarizeSupplierDuplicates } from './supplier-roster-duplicates.js'
import { clearDepartedSupplierPurchaser } from './supplier-purchaser-departure.js'

const roster = '供应商花名册'
const endpoint = '/api/data/tables/' + encodeURIComponent(roster) + '/permissions'
const isolated = { skip: !process.env.TEST_DATABASE_URL }

async function fixture(t: test.TestContext) {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 5000 })
  await client.connect()
  t.after(() => client.end())
  // Only connection-private temporary tables are visible; no production writes.
  await client.query(`SET search_path TO pg_temp;
    CREATE TEMP TABLE users (id text PRIMARY KEY, feishu_union_id text UNIQUE, name text, avatar_url text,
      is_active boolean DEFAULT true, gray_enabled boolean DEFAULT true);
    CREATE TEMP TABLE roles (id text PRIMARY KEY, code text);
    CREATE TEMP TABLE role_assignments (user_id text, role_id text, is_active boolean DEFAULT true);
    CREATE TEMP TABLE data_permission_managers (union_id text);
    CREATE TEMP TABLE data_table_grants (category text, union_id text, permission text, created_by_union_id text,
      UNIQUE(category, union_id, permission));
    CREATE TEMP TABLE data_table_permission_events (category text, union_id text, permission text, enabled boolean, actor_union_id text);
    CREATE TEMP TABLE auth_sessions (id text, union_id text, name text, avatar_url text, acting_as_role text, expires_at timestamptz);
    INSERT INTO roles VALUES ('admin','super_admin'),('sales','sales'),('follower','order_follower');
    INSERT INTO users (id,feishu_union_id,name) VALUES
      ('actor','actor','管理超管'),('target','target','兼任超管'),('sales','sales','普通业务员'),('reader','reader','只读超管');
    INSERT INTO role_assignments(user_id,role_id) VALUES
      ('actor','admin'),('actor','sales'),('target','admin'),('target','sales'),('sales','sales'),('reader','admin');
    INSERT INTO data_permission_managers VALUES ('actor'),('sales');
    INSERT INTO data_table_grants(category,union_id,permission) VALUES
      ('供应商花名册','actor','edit'),('供应商花名册','sales','edit'),('供应商花名册','reader','read');
    INSERT INTO auth_sessions VALUES ('session','actor','管理超管',NULL,NULL,now()+interval '1 hour');`)
  const pool = {
    query: client.query.bind(client),
    connect: async () => ({ query: client.query.bind(client), release() {} }),
  } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerDataTablePermissionRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  t.after(() => app.close())
  const request = (method: 'GET' | 'PUT', url: string, payload?: object) =>
    app.inject({ method, url, payload, cookies: { test_session: 'session' } })
  return { client, pool, request }
}

test('a granted active super administrator who also sells retains roster access outside sales preview', isolated, async t => {
  const { pool } = await fixture(t)
  for (const actingAsRole of [null, 'super_admin', 'order_follower', 'quoter']) {
    assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'actor', actingAsRole })).get(roster),
      { canRead: true, canEdit: true, canManage: actingAsRole === null }, String(actingAsRole))
  }
  assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'actor', actingAsRole: 'sales' })).get(roster),
    { canRead: false, canEdit: false, canManage: false })
})

test('ordinary sales and inactive administrators stay blocked, and admin status never invents grants', isolated, async t => {
  const { client, pool } = await fixture(t)
  for (const actingAsRole of [null, 'super_admin', 'order_follower', 'quoter']) {
    assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'sales', actingAsRole })).get(roster),
      { canRead: false, canEdit: false, canManage: false })
  }
  assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'target' })).get(roster),
    { canRead: false, canEdit: false, canManage: false })
  assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'reader' })).get(roster),
    { canRead: true, canEdit: false, canManage: false })
  await client.query("UPDATE role_assignments SET is_active=false WHERE user_id='actor' AND role_id='admin'")
  assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'actor' })).get(roster),
    { canRead: false, canEdit: false, canManage: false })
  await client.query("UPDATE role_assignments SET is_active=true WHERE user_id='actor' AND role_id='admin'")
  assert.equal((await getDataTablePermissions(pool, { unionId: 'actor' })).get(roster)?.canEdit, true)
  await client.query("UPDATE users SET is_active=false WHERE id='actor'")
  assert.equal((await getDataTablePermissions(pool, { unionId: 'actor' })).get(roster)?.canRead, false)
})

test('roster searches and old member labels distinguish real administrators from sales managers', isolated, async t => {
  const { request, client } = await fixture(t)
  const people = await request('GET', '/api/data/permission-people?' + new URLSearchParams({ q: '超管', category: roster }))
  assert.equal(people.statusCode, 200, people.body)
  assert.deepEqual(people.json().users.map((p: { unionId: string }) => p.unionId).sort(), ['actor', 'reader', 'target'])
  const sales = await request('GET', '/api/data/permission-people?' + new URLSearchParams({ q: '业务员', category: roster }))
  assert.equal(sales.statusCode, 200, sales.body)
  assert.deepEqual(sales.json().users, [])
  const response = await request('GET', endpoint)
  assert.equal(response.statusCode, 200, response.body)
  const members = response.json()
  for (const group of [members.editors, members.managers]) {
    assert.equal(group.find((p: { unionId: string }) => p.unionId === 'actor').authorizationBlocked, undefined)
    assert.equal(group.find((p: { unionId: string }) => p.unionId === 'sales').authorizationBlocked, true)
  }
  await client.query("UPDATE auth_sessions SET acting_as_role='order_follower'")
  assert.equal((await request('GET', endpoint)).statusCode, 403, 'preview cannot manage permissions')
})

test('locked grant checks accept active admin sales accounts, reject ordinary sales and retain audit/idempotency', isolated, async t => {
  const { request, client } = await fixture(t)
  for (const permission of ['read', 'edit']) {
    const payload = { unionId: 'target', permission, enabled: true }
    const added = await request('PUT', endpoint, payload)
    assert.equal(added.statusCode, 200, added.body)
    assert.equal((await request('PUT', endpoint, payload)).statusCode, 200)
    const denied = await request('PUT', endpoint, { ...payload, unionId: 'sales' })
    assert.equal(denied.statusCode, 400)
    assert.equal(denied.json().error, 'supplier_roster_sales_forbidden')
  }
  assert.equal((await client.query('SELECT count(*)::int AS count FROM data_table_permission_events')).rows[0].count, 2)
  await client.query("UPDATE role_assignments SET is_active=false WHERE user_id='target' AND role_id='admin'")
  assert.equal((await request('PUT', endpoint, { unionId: 'target', permission: 'read', enabled: true })).statusCode, 400)
  assert.equal((await request('PUT', endpoint, { unionId: 'target', permission: 'edit', enabled: false })).statusCode, 200)
  assert.deepEqual((await client.query("SELECT permission FROM data_table_grants WHERE union_id='target'")).rows, [{ permission: 'read' }])
})

test('historic roster reminders remain visible to real administrators and disappear when that role is revoked', isolated, async t => {
  const { client } = await fixture(t)
  const query = `SELECT u.feishu_union_id AS person,v.type,${supplierRosterNoticeVisibleSql('v.type', 'u.feishu_union_id')} AS visible
    FROM users u CROSS JOIN (VALUES ('supplier.roster.duplicates'),('supplier.roster.purchaser_departed'),('quote.return')) v(type)
    WHERE u.feishu_union_id IN ('actor','sales') ORDER BY person,type`
  for (const row of (await client.query(query)).rows) {
    assert.equal(row.visible, row.person === 'actor' || row.type === 'quote.return', row.person + row.type)
  }
  await client.query("UPDATE role_assignments SET is_active=false WHERE user_id='actor' AND role_id='admin'")
  for (const row of (await client.query(query)).rows) assert.equal(row.visible, row.type === 'quote.return')
})

test('both reminder generators select actual admin editors and drop them when their admin role is revoked', isolated, async t => {
  const { client } = await fixture(t)
  const recipients: string[] = []
  const query = async (sql: string, params?: unknown[]) => {
    // Execute the generators' real recipient SQL against the private tables.
    // Other operations are isolated fixtures: no notification or business writes.
    if (sql.includes('SELECT DISTINCT u.feishu_union_id')) return client.query(sql, params)
    if (sql.includes('SELECT id FROM users')) return { rows: [{ id: 'departed' }] }
    if (sql.includes('FROM reference_records') && sql.includes('FOR UPDATE')) return {
      rows: [{ id: 'supplier', business_id: '1', source_version: 1, payload: { fields: { 供应商名称: '供应商样本', 采购员: 'departed' } } }],
    }
    if (sql.includes('FROM reference_records')) return { rows: [{ supplier: '供应商样本', purchasers: ['甲', '乙'], rows: 2 }] }
    if (sql.includes('UPDATE reference_records')) return { rows: [], rowCount: 1 }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'fixture-outbox' }] }
    if (sql.includes('INSERT INTO notifications')) recipients.push(String(params?.[0]))
    return { rows: [] }
  }
  const pool = { connect: async () => ({ query, release() {} }) } as unknown as Pool
  const config = { WEB_BASE_URL: 'https://example.test' }
  const run = async () => {
    recipients.length = 0
    await summarizeSupplierDuplicates(pool, config, { summaryDate: '2026-11-13' })
    const duplicates = [...recipients]
    recipients.length = 0
    await clearDepartedSupplierPurchaser(pool, config, { unionId: 'departed', name: '离职采购员样本' })
    return { duplicates, departures: [...recipients] }
  }
  assert.deepEqual(await run(), { duplicates: ['actor'], departures: ['actor'] })
  await client.query("UPDATE role_assignments SET is_active=false WHERE user_id='actor' AND role_id='admin'")
  assert.deepEqual(await run(), { duplicates: [], departures: [] })
})
