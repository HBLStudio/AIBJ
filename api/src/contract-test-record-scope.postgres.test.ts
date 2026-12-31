import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { registerContractFieldSaveRoute } from './contract-field-save.js'
import { registerContractExportDownloadRoute } from './contract-export-download.js'
import { registerContractExportRoute } from './contract-export-route.js'
import { registerBatchPreflightRoutes } from './batch-preflight-routes.js'
import { contractFieldSaveToken } from './contract-field-policy.js'
import { loadVisibleContractRow, loadVisibleContractRows } from './contract-access.js'
import { loadVisibleLaborRow, type WorkspaceRole } from './labor-workspace-access.js'
import { PURCHASER_TRAINING_BATCH } from './test-record-scope.js'
import { collaborationProductionJoin, collaborationScopeSql } from './supplier-collaboration-outbox.js'

const connectionString = process.env.TEST_DATABASE_URL
const isolated = { skip: !connectionString }
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

async function fixture(t: test.TestContext, logger = false) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && (/test/.test(target.pathname) || /^\/aibj_ci_[0-9a-f]{16}$/.test(target.pathname)))
  const db = new Client({ connectionString, statement_timeout: 10000 })
  await db.connect()
  t.after(() => db.end())
  await db.query('SET search_path TO pg_temp, public')
  // Clone the migrated schema instead of inventing columns or types. Only these
  // empty connection-private tables are reachable by the actual route queries.
  for (const table of [
    'users', 'auth_sessions', 'roles', 'role_assignments', 'personnel_workspace_scopes', 'permission_policies',
    'quotes', 'quote_calculations', 'business_record_ids', 'production_orders', 'production_quotes',
    'labor_fee_confirmations', 'supplier_contracts', 'labor_save_records', 'contract_save_records',
    'contract_export_items', 'contract_export_records', 'file_assets', 'audit_logs', 'reference_records',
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
  const app = Fastify({ logger })
  t.after(() => app.close())
  await app.register(cookie)
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-scope-'))
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: businessDataDir })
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
  return { db, pool, app, assign, get, config }
}

test('real contract list reclassifies issued contracts with change evidence and keeps pending changes separate', isolated, async t => {
  const { db, assign, get } = await fixture(t)
  await assign('buyer', 'purchaser')
  const statuses = ['已变更', '已下发', '已下发', '已下发', '已下发', '已撤回', '已作废', '未下发', '已下发', '已下发', '已下发', '已下发', '已下发']
  for (const [index, status] of statuses.entries()) {
    await db.query(`INSERT INTO production_quotes (id, feishu_record_id, payload, labor_status, contract_status,
        source_base_token, source_table_id, purchaser_union_id, sync_status, source_revision)
      VALUES ($1, $2, $3, $4, $5, 'scope-base', 'scope-table', $6, 'synced', 1)`,
    [uuid(400 + index), `recCategory${index}`, { fields: { SKU: `CATEGORYCASE${index}` } }, status === '已撤回' ? '老板审核' : '审核通过', status, index === 8 ? 'other-admin' : 'buyer'])
    await db.query(`INSERT INTO labor_fee_confirmations (id, production_quote_id, snapshot, version, sync_status)
      VALUES ($1, $2, '{}', 1, 'synced')`, [uuid(500 + index), uuid(400 + index)])
    await db.query(`INSERT INTO supplier_contracts (id, production_quote_id, payload, status, supplier_name)
      VALUES ($1, $2, '{}', $3, '测试供应商')`, [uuid(600 + index), uuid(400 + index), status])
  }
  await db.query(`INSERT INTO contract_export_records (id, file_name, record_count, exported_at)
    VALUES ($1, '测试合同.xlsx', 5, '2026-12-31T07:58:51Z')`, [uuid(700)])
  for (const [index, previousStatus] of [[1, '已变更'], [2, '未下发'], [4, '未下发'], [6, '已变更'], [12, '未下发']] as const) {
    await db.query(`INSERT INTO contract_export_items (export_id, contract_id, production_quote_id, previous_status, next_status)
      VALUES ($1, $2, $3, $4, '已下发')`, [uuid(700), uuid(600 + index), uuid(400 + index), previousStatus])
  }
  const amountSaves = [
    // First issue after initial pricing and plate fee entry as in GZON0020-18K.
    [4, 1, '07:49:32', { fields: { 合同状态: '未下发' }, confirmation: {} }, { confirmation: { 最终价格: '12' } }],
    [4, 2, '07:51:37', { fields: { 合同状态: '未下发' }, confirmation: { 最终价格: '12' } }, { confirmation: { 最终价格: '12', 最终版费: '150' } }],
    // Historical saves carry no status. The issue can only explain later saves.
    [12, 1, '07:50:19', { confirmation: {} }, { confirmation: { 最终价格: '12', 样品费: '0' } }],
    [2, 1, '08:00:00', { confirmation: { 最终版费: '10' } }, { confirmation: { 最终版费: '0' } }],
    [11, 1, '08:00:00', { confirmation: {} }, { confirmation: { 样品费: '20' } }],
    // A retained issued status is sufficient even without the historical file.
    [10, 1, '08:00:00', { fields: { 合同状态: '已下发供应商' }, confirmation: { 样品费: '20' } }, { confirmation: { 样品费: null } }],
    ...[5, 7, 8, 9].map(index => [index, 1, '08:00:00', { fields: { 合同状态: '已下发' }, confirmation: { 最终版费: '10' } }, { confirmation: { 最终版费: index === 9 ? '10' : '0' } }] as const),
  ] as const
  for (const [index, version, time, before, after] of amountSaves) {
    await db.query(`INSERT INTO labor_save_records (labor_fee_confirmation_id, action, version, before_value, after_value, created_at)
      VALUES ($1, 'labor.fields.save', $2, $3, $4, $5)`, [uuid(500 + index), version, before, after, `2026-12-31T${time}Z`])
  }
  await db.query(`INSERT INTO audit_logs (entity_type, entity_id, action, before_value, after_value, source)
    VALUES ('labor_fee_confirmation', $1, 'labor.approve', '{}', '{"contractStatus":"已变更"}', 'local')`, [uuid(503)])

  const read = async (filters: Record<string, string> = {}) => {
    const params = new URLSearchParams({ query: 'CATEGORYCASE', searchScope: 'sku', ...filters })
    const response = await get(`/api/supplier-contracts?${params}`, 'buyer')
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  const all = await read({ sortField: 'contractStatus', sortDirection: 'asc', pageSize: '20' })
  assert.deepEqual(all.summary.byStatus, { 已变更: 1, 已变更已下发: 4, 已下发: 4, 已撤回: 1, 已作废: 1, 未下发: 1 })
  assert.equal(all.summary.byCategory.changed, all.summary.byStatus.已变更 + all.summary.byStatus.已变更已下发)
  const rows = new Map<string, string>(all.records.map((record: { id: string; contractStatus: string }) => [record.id, record.contractStatus]))
  assert.deepEqual(statuses.map((_, index) => rows.get(uuid(600 + index))),
    ['已变更', '已变更已下发', '已变更已下发', '已变更已下发', '已下发', '已撤回', '已作废', '未下发', undefined, '已下发', '已变更已下发', '已下发', '已下发'])
  const changed = await read({ category: 'changed' })
  assert.equal(changed.total, 5)
  assert.deepEqual(changed.summary.byStatus, { 已变更: 1, 已变更已下发: 4 })
  const selection = await read({ category: 'changed', idsOnly: '1' })
  assert.deepEqual([...selection.ids].sort(), [600, 601, 602, 603, 610].map(uuid))
  const issuedSelection = await read({ status: '已下发', idsOnly: '1' })
  assert.deepEqual([...issuedSelection.ids].sort(), [604, 609, 611, 612].map(uuid))
  for (const value of ['待提交变更', '已撤回', '撤回工费审核', '已变更已下发', '已下发供应商', '合同已变更']) {
    const result = await read({ columnFilters: JSON.stringify([{ field: 'contractStatus', values: [value] }]) })
    const expected = value === '已变更已下发' ? [601, 602, 603, 610] : value === '已下发供应商' ? [604, 609, 611, 612] : value === '合同已变更' ? [600] : [605]
    assert.deepEqual(result.records.map((record: { id: string }) => record.id).sort(), expected.map(uuid), value)
  }
  const oldLink = await read({ status: '已撤回' })
  assert.deepEqual(oldLink.records.map((record: { id: string }) => record.id), [uuid(605)])
  const saved = await db.query('SELECT contract_status FROM production_quotes WHERE id >= $1 ORDER BY id', [uuid(400)])
  assert.deepEqual(saved.rows.map(row => row.contract_status), statuses)
})

test('real contract export and issue routes return Excel and only successful issue changes the list and archive', isolated, async t => {
  const { db, pool, app, assign, get, config } = await fixture(t, true)
  await assign(owner, 'super_admin')
  await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('super_admin', 'contract', 'contract.export', 'allow', true)`)
  for (const table of ['labor_comments', 'labor_comment_attachments', 'quote_comments', 'quote_comment_attachments', 'contract_purchase_batch_counters']) {
    await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING INDEXES)`)
  }
  await db.query(`INSERT INTO reference_records (category, feishu_record_id, payload)
    VALUES ('供应商花名册', 'roster-0', $1), ('供应商花名册', 'roster-2', $2)`,
  [{ fields: { 供应商名称: '供应商0', 采购员: 'buyer' } }, { fields: { 供应商名称: '供应商2', 采购员: 'buyer' } }])
  await db.query(`UPDATE production_quotes SET feishu_record_id = NULL, contract_status = CASE WHEN id = $1 THEN '已变更' ELSE '已下发' END
    WHERE id IN ($1, $2)`, [uuid(100), uuid(102)])
  await db.query(`UPDATE supplier_contracts SET status = CASE WHEN id = $1 THEN '已变更' ELSE '已下发' END
    WHERE id IN ($1, $2)`, [uuid(300), uuid(302)])
  await registerContractExportRoute(app, config, pool)
  const post = (action: string, ids: number[]) => app.inject({ method: 'POST', url: `/api/supplier-contracts/${action}`,
    headers: { cookie: `test_session=${owner}` }, payload: { recordIds: ids.map(uuid) } })
  const assertExcel = async (response: Awaited<ReturnType<typeof post>>, sku: string) => {
    assert.equal(response.statusCode, 200, response.body.slice(0, 400))
    assert.match(response.headers['content-type'] ?? '', /spreadsheetml/)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(response.rawPayload as unknown as Parameters<typeof workbook.xlsx.load>[0])
    const contents: string[] = []
    for (const sheet of workbook.worksheets) sheet.eachRow(row => row.eachCell(cell => contents.push(cell.text)))
    assert.ok(contents.includes(sku))
  }
  const snapshot = async () => (await db.query(`SELECT
    (SELECT jsonb_agg(to_jsonb(pq) ORDER BY id) FROM production_quotes pq) AS quotes,
    (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM supplier_contracts c) AS contracts,
    (SELECT count(*)::int FROM contract_export_items) AS exports,
    (SELECT jsonb_agg(to_jsonb(counter) ORDER BY batch_date) FROM contract_purchase_batch_counters counter) AS batches,
    (SELECT count(*)::int FROM contract_save_records) AS saves,
    (SELECT count(*)::int FROM audit_logs) AS history`)).rows[0]
  const before = await snapshot()
  await assertExcel(await post('export-file', [300, 302]), 'SCOPE-0')
  await assertExcel(await post('export', [300]), 'SCOPE-0')
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(await fs.readdir(config.BUSINESS_DATA_DIR), [])
  const mixed = await post('issue', [300, 302])
  assert.equal(mixed.statusCode, 403)
  assert.equal(mixed.json().error, 'contract_issue_status_forbidden')
  assert.deepEqual(await snapshot(), before)

  await db.query(`ALTER TABLE contract_export_items ADD CONSTRAINT fail_issue CHECK (next_status <> '已下发') NOT VALID`)
  assert.equal((await post('issue', [300])).statusCode, 500)
  assert.deepEqual(await snapshot(), before)
  await db.query('ALTER TABLE contract_export_items DROP CONSTRAINT fail_issue')

  const issued = await post('issue', [300])
  await assertExcel(issued, 'SCOPE-0')
  assert.equal((await db.query('SELECT status FROM supplier_contracts WHERE id=$1', [uuid(300)])).rows[0].status, '已下发')
  assert.deepEqual((await db.query('SELECT previous_status, next_status FROM contract_export_items')).rows,
    [{ previous_status: '已变更', next_status: '已下发' }])
  const list = await get('/api/supplier-contracts')
  assert.equal(list.statusCode, 200, list.body)
  assert.deepEqual(list.json().summary.byStatus, { 已下发: 1, 已变更已下发: 1 })
  for (const [status, expected] of [['已下发', 302], ['已变更已下发', 300]] as const) {
    const matching = await get(`/api/supplier-contracts?status=${status}`)
    assert.equal(matching.statusCode, 200, matching.body)
    assert.deepEqual(matching.json().records.map((record: { id: string; contractStatus: string }) => [record.id, record.contractStatus]), [[uuid(expected), status]])
    const ids = await get(`/api/supplier-contracts?status=${status}&idsOnly=true`)
    assert.equal(ids.statusCode, 200, ids.body)
    assert.deepEqual(ids.json().ids, [uuid(expected)])
  }
  const filters = encodeURIComponent(JSON.stringify([{ field: 'contractStatus', values: ['已变更已下发'] }]))
  const filtered = await get(`/api/supplier-contracts?columnFilters=${filters}&sortField=contractStatus&sortDirection=asc`)
  assert.equal(filtered.statusCode, 200, filtered.body)
  assert.deepEqual(filtered.json().records.map((record: { id: string }) => record.id), [uuid(300)])
  assert.equal((await post('issue', [300])).statusCode, 403)
  const afterIssue = await snapshot()
  await assertExcel(await post('export-file', [300]), 'SCOPE-0')
  assert.deepEqual(await snapshot(), afterIssue)
})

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
  assert.equal(buyer.json().testTotal, 0)
  assert.equal(buyer.json().summary.byCategory.unassignedPurchaser, 1, 'global unassigned count uses the production quote mark')
})

test('buyers issue their own training contract with an SRM matching workbook and a scoped collaboration event', isolated, async t => {
  const { db, pool, app, get, assign, config } = await fixture(t, true)
  await assign('buyer', 'purchaser')
  await assign('other-admin', 'purchaser')
  await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('purchaser', 'contract', 'contract.export', 'allow', true)`)
  for (const table of ['labor_comments', 'labor_comment_attachments', 'quote_comments', 'quote_comment_attachments',
    'contract_purchase_batch_counters', 'supplier_contract_sync_state', 'supplier_collaboration_outbox']) {
    await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING INDEXES)`)
  }
  const collaborationConfig = {
    ...config, SUPPLIER_COLLABORATION_ENV: '正式', SUPPLIER_COLLABORATION_DATA_SCOPE: '正式业务',
    SUPPLIER_COLLABORATION_SNAPSHOT_V2: 'true',
  } as const
  await registerContractExportRoute(app, collaborationConfig, pool)
  await registerContractExportDownloadRoute(app, collaborationConfig, pool)
  await registerBatchPreflightRoutes(app, collaborationConfig, pool)
  const roles = new Set<WorkspaceRole>(['purchaser'])
  const mark = { testRecordOwnerUnionId: owner, srmPurchaserTrainingBatch: PURCHASER_TRAINING_BATCH }
  await db.query(`INSERT INTO production_orders (id, supplier_code, payload) VALUES ($1,'SUP-02997',$2)`, [uuid(800), mark])
  await db.query(`UPDATE production_quotes SET payload=payload || $1::jsonb, production_order_id=$2, feishu_record_id=NULL,
    supplier_code='SUP-02997', supplier_name='专属测试供应商' WHERE id=$3`, [mark, uuid(800), uuid(101)])
  await db.query(`UPDATE supplier_contracts SET supplier_code='SUP-02997', supplier_name='专属测试供应商' WHERE id=$1`, [uuid(301)])
  await db.query(`INSERT INTO reference_records(category, feishu_record_id, supplier_code, payload)
    VALUES ('供应商花名册','test-training-supplier','SUP-02997',$1)`, [{ fields: { 供应商名称: '专属测试供应商', 采购员: 'buyer' } }])
  const own = await get('/api/supplier-contracts?scope=test&idsOnly=true', 'buyer')
  assert.equal(own.statusCode, 200, own.body)
  assert.deepEqual(own.json().ids, [uuid(301)])
  const other = await get('/api/supplier-contracts?scope=test&idsOnly=true', 'other-admin')
  assert.equal(other.statusCode, 200, other.body)
  assert.deepEqual(other.json().ids, [])
  assert.deepEqual((await get('/api/supplier-contracts?idsOnly=true', 'buyer')).json().ids, [uuid(300)])
  assert.ok(await loadVisibleContractRow(pool, uuid(301), roles, 'buyer'))
  assert.equal(await loadVisibleContractRow(pool, uuid(301), roles, 'other-admin'), null)
  assert.equal(await loadVisibleContractRow(pool, uuid(303), roles, 'buyer'), null)
  const scope = async (id: number) => (await db.query(`SELECT (${collaborationScopeSql}) AS scope
    FROM supplier_contracts c JOIN production_quotes pq ON pq.id=c.production_quote_id
    ${collaborationProductionJoin} WHERE c.id=$1`, [uuid(id)])).rows[0].scope
  assert.equal(await scope(301), '正式业务')
  assert.equal(await scope(303), '隔离测试')
  await db.query(`UPDATE supplier_contracts SET supplier_code='SUP-02990' WHERE id=$1`, [uuid(301)])
  assert.equal(await scope(301), '隔离测试')
  await db.query(`UPDATE supplier_contracts SET supplier_code='SUP-02997' WHERE id=$1`, [uuid(301)])
  await db.query(`UPDATE reference_records SET supplier_code='SUP-02998' WHERE supplier_code='SUP-02997'`)
  await db.query(`UPDATE production_orders SET supplier_code='SUP-02998' WHERE id=$1`, [uuid(800)])
  await db.query(`UPDATE production_quotes SET supplier_code='SUP-02998' WHERE id=$1`, [uuid(101)])
  await db.query(`UPDATE supplier_contracts SET supplier_code='SUP-02998' WHERE id=$1`, [uuid(301)])
  assert.equal(await scope(301), '隔离测试', 'matching supplier ownership does not authorize an out-of-batch supplier')
  await db.query(`UPDATE reference_records SET supplier_code='SUP-02997' WHERE supplier_code='SUP-02998'`)
  await db.query(`UPDATE production_orders SET supplier_code='SUP-02997' WHERE id=$1`, [uuid(800)])
  await db.query(`UPDATE production_quotes SET supplier_code='SUP-02997' WHERE id=$1`, [uuid(101)])
  await db.query(`UPDATE supplier_contracts SET supplier_code='SUP-02997' WHERE id=$1`, [uuid(301)])

  const post = (url: string, unionId: string, payload: object) => app.inject({ method: 'POST', url,
    headers: { cookie: `test_session=${unionId}` }, payload })
  const preflight = await post('/api/batch-preflight', 'buyer', { action: 'contract.export', ids: [uuid(301)] })
  assert.equal(preflight.statusCode, 200, preflight.body)
  assert.deepEqual(preflight.json().eligible.map((item: { id: string }) => item.id), [uuid(301)])
  const review = await post('/api/supplier-contracts/issue-image-review', 'buyer', { recordIds: [uuid(301)] })
  assert.equal(review.statusCode, 200, review.body)
  assert.equal(review.json().totalUnavailable, 0)
  assert.equal(review.json().totalImages, 0)
  const issue = (unionId: string) => post('/api/supplier-contracts/issue', unionId,
    { recordIds: [uuid(301)], imagePolicy: 'pending' })
  assert.equal((await issue('other-admin')).statusCode, 403)
  const issued = await issue('buyer')
  assert.equal(issued.statusCode, 200, issued.body.slice(0, 400))
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(issued.rawPayload as unknown as Parameters<typeof workbook.xlsx.load>[0])
  const rows = workbook.worksheets.flatMap(sheet => {
    let matchColumn = 0
    const matching: { code: string; hidden: boolean }[] = []
    sheet.eachRow(row => {
      row.eachCell((cell, column) => { if (cell.text === '匹配码') matchColumn = column })
      if (matchColumn && row.getCell(matchColumn).text !== '匹配码' && row.getCell(matchColumn).text) {
        matching.push({ code: row.getCell(matchColumn).text, hidden: sheet.getColumn(matchColumn).hidden })
      }
    })
    return matching
  })
  assert.ok(rows.some(row => row.code === uuid(301) && row.hidden))
  const events = (await db.query('SELECT event_type, data_scope, status, payload FROM supplier_collaboration_outbox')).rows
  assert.equal(events.length, 1)
  assert.equal(events[0].event_type, '首次下发')
  assert.equal(events[0].data_scope, '正式业务')
  assert.equal(events[0].status, 'pending')
  assert.equal(events[0].payload.合同永久编号, uuid(301))
  assert.equal(events[0].payload.合同快照.供应商永久编号, 'SUP-02997')
  assert.equal(events[0].payload.合同快照.采购员飞书统一身份, 'buyer')
  assert.equal((await db.query('SELECT status FROM supplier_contracts WHERE id=$1', [uuid(301)])).rows[0].status, '已下发')
  const archive = (await db.query('SELECT id FROM contract_export_records')).rows[0].id
  const archiveUrl = `/api/supplier-contracts/${uuid(301)}/exports/${archive}/file`
  assert.equal((await get(archiveUrl, 'other-admin')).statusCode, 404)
  assert.deepEqual((await get(archiveUrl, 'buyer')).rawPayload, issued.rawPayload)
  assert.deepEqual((await get('/api/supplier-contracts?idsOnly=true', 'buyer')).json().ids, [uuid(300)])

  await db.query(`UPDATE production_quotes SET contract_status='已变更',
    payload=jsonb_set(payload, '{fields,下单数量}', '46'::jsonb) WHERE id=$1`, [uuid(101)])
  await db.query(`UPDATE supplier_contracts SET status='已变更' WHERE id=$1`, [uuid(301)])
  const reissued = await issue('buyer')
  assert.equal(reissued.statusCode, 200, reissued.body.slice(0, 400))
  const revisions = (await db.query('SELECT sync_seq::int, event_type, data_scope FROM supplier_collaboration_outbox ORDER BY sync_seq')).rows
  assert.deepEqual(revisions, [
    { sync_seq: 1, event_type: '首次下发', data_scope: '正式业务' },
    { sync_seq: 2, event_type: '内容变化', data_scope: '正式业务' },
  ])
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
