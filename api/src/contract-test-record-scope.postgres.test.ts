import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { registerContractFieldSaveRoute } from './contract-field-save.js'
import { registerContractExportDownloadRoute } from './contract-export-download.js'
import { contractFieldSaveToken } from './contract-field-policy.js'
import { loadVisibleContractRow, loadVisibleContractRows } from './contract-access.js'
import { loadVisibleLaborRow, type WorkspaceRole } from './labor-workspace-access.js'

const connectionString = process.env.TEST_DATABASE_URL
const isolated = { skip: !connectionString }
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

async function fixture(t: test.TestContext) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && /test/.test(target.pathname))
  const db = new Client({ connectionString, statement_timeout: 10000 })
  await db.connect()
  t.after(() => db.end())
  await db.query('SET search_path TO pg_temp')
  // Clone the migrated schema instead of inventing columns or types. Only these
  // empty connection-private tables are reachable by the actual route queries.
  for (const table of [
    'users', 'auth_sessions', 'roles', 'role_assignments', 'personnel_workspace_scopes', 'permission_policies',
    'quotes', 'quote_calculations', 'business_record_ids', 'production_orders', 'production_quotes',
    'labor_fee_confirmations', 'supplier_contracts', 'labor_save_records', 'contract_save_records',
    'contract_export_items', 'contract_export_records', 'file_assets', 'audit_logs',
  ]) await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS)`)
  const laborColumns = (await db.query(`SELECT attname FROM pg_attribute
    WHERE attrelid='pg_temp.labor_fee_confirmations'::regclass AND attnum>0 AND NOT attisdropped`)).rows.map(r => r.attname)
  assert.ok(laborColumns.includes('snapshot'))
  assert.ok(!laborColumns.includes('payload'), 'the fixture must not invent a labor payload column')
  for (const [index, role] of ['super_admin', 'workspace_reader', 'workspace_editor', 'purchaser'].entries()) {
    await db.query('INSERT INTO roles (id, code, name) VALUES ($1, $2, $2)', [uuid(20 + index), role])
    for (const workspace of ['contract', 'labor']) {
      await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
        VALUES ($1, $2, 'workspace.access', 'allow', true), ($1, $2, $3, 'allow', true)`,
      [role, workspace, `${workspace}.save`])
    }
  }
  for (const [index, unionId] of [owner, 'other-admin', 'buyer'].entries()) {
    await db.query('INSERT INTO users (id, feishu_union_id, name, is_active, gray_enabled) VALUES ($1, $2, $2, true, false)', [uuid(1 + index), unionId])
    await db.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $1, $1, now() + interval '1 day')", [unionId])
  }
  // Only the production quote carries the persistent test mark. Contract payload
  // and labor snapshot are ordinary business data and must stay untouched.
  for (const [index, marked, buyer] of [[0, false, 'buyer'], [1, true, 'buyer'], [2, false, null], [3, true, null]] as const) {
    const payload = { fields: { SKU: `SCOPE-${index}`, 生产要求: `说明${index}` }, ...(marked ? { testRecordOwnerUnionId: owner } : {}) }
    await db.query(`INSERT INTO production_quotes (id, feishu_record_id, payload, supplier_name, labor_status, contract_status, source_base_token, source_table_id,
      purchaser_union_id, effective_quoter_union_id, sync_status, source_revision)
      VALUES ($1, $2, $3, $4, '审核通过', '未下发', 'scope-base', 'scope-table', $5, 'quoter', 'synced', 1)`,
    [uuid(100 + index), `recSCOPE${index}`, payload, `供应商${index}`, buyer])
    await db.query(`INSERT INTO labor_fee_confirmations
      (id, production_quote_id, snapshot, final_price, final_plate_fee, version, sync_status, created_at, updated_at)
      VALUES ($1, $2, '{"business":"original"}', 2, 0, 1, 'synced', now(), now())`, [uuid(200 + index), uuid(100 + index)])
    await db.query(`INSERT INTO supplier_contracts (id, production_quote_id, payload, status, supplier_name, created_at, updated_at)
      VALUES ($1, $2, '{"business":"original"}', '未下发', '供应商', now(), now())`, [uuid(300 + index), uuid(100 + index)])
  }
  // List routes run concurrent reads; serialize this connection-private fixture
  // without mocking any business SQL or relying on deprecated client queuing.
  let pending: Promise<unknown> = Promise.resolve()
  const query = (sql: string, values?: unknown[]) => {
    const result = pending.then(() => db.query(sql, values))
    pending = result.catch(() => undefined)
    return result
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = Fastify({ logger: false })
  t.after(() => app.close())
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  await registerLaborListRoutes(app, config, pool)
  await registerContractFieldSaveRoute(app, config, pool)
  const assign = async (unionId: string, role: WorkspaceRole) => {
    const user = (await db.query('SELECT id FROM users WHERE feishu_union_id=$1', [unionId])).rows[0].id
    await db.query('DELETE FROM role_assignments WHERE user_id=$1', [user])
    await db.query('DELETE FROM personnel_workspace_scopes WHERE user_id=$1', [user])
    await db.query('INSERT INTO role_assignments (user_id, role_id, is_active) SELECT $1, id, true FROM roles WHERE code=$2', [user, role])
    for (const workspace of ['contract', 'labor']) await db.query('INSERT INTO personnel_workspace_scopes VALUES ($1, $2, $3)', [user, role, workspace])
  }
  const get = (url: string, unionId = owner) => app.inject({ url, headers: { cookie: `test_session=${unionId}` } })
  return { db, pool, app, assign, get }
}

test('real contract lists use related production quote marks for owner formal/test rows, summaries, facets, ids and testTotal', isolated, async t => {
  const { get, assign } = await fixture(t)
  await assign(owner, 'super_admin')
  for (const scope of ['', 'regular', 'test']) {
    const response = await get(`/api/supplier-contracts?scope=${scope}`)
    assert.equal(response.statusCode, 200, response.body)
    const body = response.json()
    const indices = scope === 'test' ? [1, 3] : [0, 2]
    assert.deepEqual(body.records.map((r: { id: string }) => r.id).sort(), indices.map(i => uuid(300 + i)), `${scope || 'default'} rows`)
    assert.equal(body.total, 2)
    assert.equal(body.testTotal, 2)
    assert.equal(body.summary.total, 2)
    assert.equal(body.summary.byStatus['未下发'], 2)
    assert.equal(body.summary.byCategory.unassignedPurchaser, 1)
    assert.deepEqual(body.columnFilterFields.find((f: { field: string }) => f.field === 'supplier').options, [])
    const selected = await get(`/api/supplier-contracts?scope=${scope}&idsOnly=true`)
    assert.equal(selected.statusCode, 200, selected.body)
    assert.deepEqual(selected.json().ids.sort(), indices.map(i => uuid(300 + i)))
    assert.equal(selected.json().total, 2)
  }
  const filtered = encodeURIComponent(JSON.stringify([{ field: 'sku', values: ['SCOPE-1'] }]))
  const filteredResponse = await get(`/api/supplier-contracts?scope=test&columnFilters=${filtered}&category=changed&status=已变更`)
  assert.equal(filteredResponse.statusCode, 200, filteredResponse.body)
  assert.equal(filteredResponse.json().total, 0)
  assert.equal(filteredResponse.json().testTotal, 1, 'status/category must not hide the test entry count')
  const searched = await get('/api/supplier-contracts?query=SCOPE-3')
  assert.equal(searched.json().total, 0)
  assert.equal(searched.json().testTotal, 1, 'test entry retains the search and original permission range')
})

test('real reader/editor and another administrator cannot bypass inherited contract or labor isolation', isolated, async t => {
  const { pool, get, assign } = await fixture(t)
  for (const role of ['super_admin', 'workspace_reader', 'workspace_editor'] as const) {
    for (const who of [owner, 'other-admin']) {
      await assign(who, role)
      const regular = await get('/api/supplier-contracts', who)
      assert.equal(regular.statusCode, 200, regular.body)
      assert.equal(regular.json().total, 2)
      assert.equal(regular.json().testTotal, who === owner ? 2 : undefined)
      const tests = await get('/api/supplier-contracts?scope=test', who)
      assert.equal(tests.statusCode, who === owner ? 200 : 403, tests.body)
      const roles = new Set<WorkspaceRole>([role])
      assert.equal(Boolean(await loadVisibleContractRow(pool, uuid(301), roles, who)), who === owner)
      assert.equal((await loadVisibleContractRows(pool, [uuid(300), uuid(301)], roles, who)).length, who === owner ? 2 : 1)
      assert.equal(Boolean(await loadVisibleLaborRow(pool, uuid(201), roles, who)), who === owner)
    }
  }
  await assign(owner, 'purchaser')
  const invisible = await get('/api/supplier-contracts?scope=test')
  assert.equal(invisible.statusCode, 200, invisible.body)
  assert.equal(invisible.json().testTotal, 0, 'test scope must not expand a purchaser assignment')
  assert.equal(invisible.json().total, 0)
  await assign('buyer', 'purchaser')
  const buyer = await get('/api/supplier-contracts', 'buyer')
  assert.equal(buyer.statusCode, 200, buyer.body)
  assert.equal(buyer.json().total, 1)
  assert.equal(buyer.json().testTotal, undefined)
  assert.equal(buyer.json().summary.byCategory.unassignedPurchaser, 1, 'global unassigned count uses the production quote mark')
})

test('real contract editor cannot save inherited test data, including a mark added after initial visibility', isolated, async t => {
  const { db, pool, app, assign } = await fixture(t)
  await assign('other-admin', 'workspace_editor')
  const roles = new Set<WorkspaceRole>(['workspace_editor'])
  const formal = (await loadVisibleContractRow(pool, uuid(300), roles, 'other-admin'))!
  const save = (id: string, token: string) => app.inject({
    method: 'PUT', url: `/api/supplier-contracts/${id}`, headers: { cookie: 'test_session=other-admin' },
    payload: { fields: { 生产要求: 'attempt' }, fieldSaveToken: token },
  })
  assert.equal((await save(uuid(301), contractFieldSaveToken(formal))).statusCode, 404)
  const originalQuery = pool.query
  let marked = false
  pool.query = (async (...args: Parameters<typeof db.query>) => {
    const result = await db.query(...args)
    if (!marked && typeof args[0] === 'string' && args[0].includes('SELECT c.id, contract_business')) {
      marked = true
      await db.query("UPDATE production_quotes SET payload=jsonb_set(payload, '{testRecordOwnerUnionId}', to_jsonb($1::text)) WHERE id=$2", [owner, uuid(100)])
    }
    return result
  }) as typeof pool.query
  const stale = await save(uuid(300), contractFieldSaveToken(formal))
  pool.query = originalQuery
  assert.equal(marked, true)
  assert.equal(stale.statusCode, 409, stale.body)
  assert.equal((await db.query('SELECT count(*)::int AS total FROM contract_save_records')).rows[0].total, 0)
  assert.deepEqual((await db.query('SELECT payload FROM supplier_contracts WHERE id=$1', [uuid(300)])).rows[0].payload, { business: 'original' })
  assert.deepEqual((await db.query('SELECT snapshot FROM labor_fee_confirmations WHERE id=$1', [uuid(200)])).rows[0].snapshot, { business: 'original' })
})

test('real archive download checks every item including a deleted contract inheriting its test mark from the production quote', isolated, async t => {
  const { db, pool, assign } = await fixture(t)
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-scope-archive-'))
  const contents = Buffer.from('mixed formal and test archive')
  await fs.writeFile(path.join(businessDataDir, 'mixed.xlsx'), contents)
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  await db.query(`INSERT INTO file_assets (id, storage_path, content_type, original_name, byte_size, sha256, access_scope)
    VALUES ($1, 'mixed.xlsx', 'application/octet-stream', 'archive.xlsx', $2, $3, 'contract_export')`, [uuid(400), contents.length, '0'.repeat(64)])
  await db.query(`INSERT INTO contract_export_records (id, file_name, file_asset_id, record_count, exported_at)
    VALUES ($1, 'archive.xlsx', $2, 2, now())`, [uuid(401), uuid(400)])
  for (const index of [0, 1]) await db.query('INSERT INTO contract_export_items (export_id, contract_id, production_quote_id) VALUES ($1, $2, $3)',
    [uuid(401), uuid(300 + index), uuid(100 + index)])
  await db.query('UPDATE supplier_contracts SET deleted_at=now() WHERE id=$1', [uuid(301)])
  await db.query('UPDATE production_quotes SET deleted_at=now() WHERE id=$1', [uuid(101)])
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerContractExportDownloadRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: businessDataDir }), pool)
  const download = (unionId: string) => app.inject({
    url: `/api/supplier-contracts/${uuid(300)}/exports/${uuid(401)}/file`,
    headers: { cookie: `test_session=${unionId}` },
  })
  for (const role of ['super_admin', 'workspace_reader', 'workspace_editor', 'purchaser'] as const) {
    const who = role === 'purchaser' ? 'buyer' : 'other-admin'
    await assign(who, role)
    const response = await download(who)
    assert.equal(response.statusCode, 404, `${role}: ${response.body}`)
  }
  await assign(owner, 'super_admin')
  const own = await download(owner)
  assert.equal(own.statusCode, 200, own.body)
  assert.deepEqual(own.rawPayload, contents)
  assert.deepEqual(await fs.readFile(path.join(businessDataDir, 'mixed.xlsx')), contents)
  assert.equal((await db.query('SELECT count(*)::int AS total FROM contract_export_items')).rows[0].total, 2)
})

test('real mixed purchaser archive checks every current reading scope and preserves the original after denial', isolated, async t => {
  const { db, pool, assign } = await fixture(t)
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-purchaser-archive-'))
  const contents = Buffer.from('two purchasers original archive')
  await fs.writeFile(path.join(businessDataDir, 'mixed.xlsx'), contents)
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  await db.query(`INSERT INTO file_assets (id, storage_path, content_type, original_name, byte_size, sha256, access_scope)
    VALUES ($1, 'mixed.xlsx', 'application/octet-stream', 'archive.xlsx', $2, $3, 'contract_export')`, [uuid(400), contents.length, '0'.repeat(64)])
  await db.query(`INSERT INTO contract_export_records (id, file_name, file_asset_id, record_count, exported_at)
    VALUES ($1, 'archive.xlsx', $2, 2, now())`, [uuid(401), uuid(400)])
  for (const index of [0, 2]) await db.query('INSERT INTO contract_export_items (export_id, contract_id, production_quote_id) VALUES ($1, $2, $3)',
    [uuid(401), uuid(300 + index), uuid(100 + index)])
  await db.query('UPDATE production_quotes SET purchaser_union_id=$1 WHERE id=$2', ['other-admin', uuid(102)])
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerContractExportDownloadRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: businessDataDir }), pool)
  const download = (unionId: string, index = 0) => app.inject({
    url: `/api/supplier-contracts/${uuid(300 + index)}/exports/${uuid(401)}/file`,
    headers: { cookie: `test_session=${unionId}` },
  })
  await assign('buyer', 'purchaser')
  await assign('other-admin', 'purchaser')
  assert.equal((await download('buyer')).statusCode, 404, 'the first buyer cannot read the second contract in the same file')
  assert.equal((await download('other-admin', 2)).statusCode, 404, 'switching the requesting contract cannot expose the other buyer')
  await assign(owner, 'purchaser')
  await db.query('UPDATE production_quotes SET purchaser_union_id=$1 WHERE id=$2', [owner, uuid(100)])
  assert.equal((await download(owner)).statusCode, 404, 'test owner identity never bypasses purchaser scope')
  await assign('other-admin', 'workspace_reader')
  assert.equal((await download('other-admin')).statusCode, 200)
  await assign('other-admin', 'workspace_editor')
  assert.equal((await download('other-admin')).statusCode, 200)
  await assign('other-admin', 'super_admin')
  assert.equal((await download('other-admin')).statusCode, 200)
  await assign('buyer', 'purchaser')
  await db.query('UPDATE production_quotes SET purchaser_union_id=$1 WHERE id=ANY($2::uuid[])', ['buyer', [uuid(100), uuid(102)]])
  assert.deepEqual((await download('buyer')).rawPayload, contents)
  await db.query('UPDATE production_quotes SET purchaser_union_id=NULL WHERE id=$1', [uuid(102)])
  assert.equal((await download('buyer')).statusCode, 404, 'an unassigned item does not authorize an ordinary buyer')
  await db.query("UPDATE users SET name='黄亚晓' WHERE feishu_union_id='buyer'")
  await db.query("UPDATE production_quotes SET purchaser_union_id='another-buyer', supplier_name='向先生' WHERE id=$1", [uuid(102)])
  assert.equal((await download('buyer')).statusCode, 200, 'the existing supplier-specific reading rule still applies to each item')
  await db.query('UPDATE supplier_contracts SET deleted_at=now() WHERE id=$1', [uuid(302)])
  await db.query("UPDATE production_quotes SET deleted_at=now(), supplier_name='普通供应商' WHERE id=$1", [uuid(102)])
  assert.equal((await download('buyer')).statusCode, 404, 'deleted items stay in the saved file and still need reading scope')
  await assign('buyer', 'workspace_reader')
  assert.deepEqual((await download('buyer')).rawPayload, contents)
  await db.query("DELETE FROM personnel_workspace_scopes WHERE workspace='contract'")
  assert.equal((await download('buyer')).statusCode, 403, 'revoked reading scope takes effect on the next download')
  assert.deepEqual(await fs.readFile(path.join(businessDataDir, 'mixed.xlsx')), contents)
  assert.equal((await db.query('SELECT count(*)::int AS total FROM contract_export_items')).rows[0].total, 2)
  // The real schema cascades export-item deletion when a contract is hard
  // deleted. Simulate that missing membership row in this temporary fixture.
  await db.query('DELETE FROM contract_export_items WHERE contract_id=$1', [uuid(302)])
  await assign('other-admin', 'super_admin')
  assert.equal((await download('other-admin')).statusCode, 404, 'an incomplete saved batch cannot be treated as fully authorized')
  assert.deepEqual(await fs.readFile(path.join(businessDataDir, 'mixed.xlsx')), contents)
})
