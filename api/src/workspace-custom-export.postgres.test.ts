import assert from 'node:assert/strict'
import test from 'node:test'
import cookie from '@fastify/cookie'
import ExcelJS from 'exceljs'
import Fastify from 'fastify'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID as testOwner } from '../../shared/test-records.js'
import { WORKSPACE_CUSTOM_EXPORT_PATH, type WorkspaceCustomExportKind } from '../../shared/workspace-custom-export.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { registerQuoteListRoutes } from './quote-list-routes.js'
import { PURCHASER_TRAINING_BATCH } from './test-record-scope.js'
import { registerWorkspaceCustomExportRoutes } from './workspace-custom-export.js'

const connectionString = process.env.TEST_DATABASE_URL
const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const people = [
  ['export-sales', '测试业务员', 'sales', 'quotation'],
  ['export-quoter', '测试报价员', 'quoter', 'labor'],
  ['export-reader', '测试只读人员', 'workspace_reader', 'contract'],
  ['export-buyer', '测试采购员', 'purchaser', 'contract'],
  [testOwner, '测试资料本人', 'super_admin', 'contract'],
] as const
const time = '2026-12-28T16:02:03.000Z'
const attachment = { name: '测试产品图.png', file_token: 'fixture-attachment' }
const contractBusinessId = 'HT202612290001'
const quoteBusinessId = 'BJ202612290001'
const laborBusinessId = 'GF202612290001'

async function fixture(t: test.TestContext) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname))
  assert.match(target.pathname, /(?:test|^\/aibj_ci_[0-9a-f]{16}$)/i)
  const db = new Client({ connectionString, statement_timeout: 10_000 })
  await db.connect()
  t.after(() => db.end())
  await db.query('SET search_path TO pg_temp, public')
  for (const table of [
    'users', 'auth_sessions', 'permission_policies', 'roles', 'role_assignments', 'personnel_workspace_scopes',
    'quotes', 'quote_list_positions', 'quote_calculations', 'quote_quoter_access', 'quote_recognition_views',
    'production_quotes', 'production_orders', 'labor_fee_confirmations', 'supplier_contracts',
    'labor_save_records', 'contract_export_items', 'contract_export_records', 'audit_logs', 'reference_records', 'business_record_ids',
  ]) await db.query('CREATE TEMP TABLE ' + table + ' (LIKE public.' + table + ' INCLUDING DEFAULTS)')
  for (const [index, [unionId, name, role, workspace]] of people.entries()) {
    const userId = uuid(10 + index)
    const roleId = uuid(20 + index)
    await db.query('INSERT INTO users (id, feishu_union_id, name) VALUES ($1, $2, $3)', [userId, unionId, name])
    await db.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $1, $2, now() + interval '1 day')", [unionId, name])
    await db.query('INSERT INTO roles (id, code, name) VALUES ($1, $2, $2)', [roleId, role])
    await db.query('INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $2, true)', [userId, roleId])
    await db.query("INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published) VALUES ($1, $2, 'workspace.access', 'allow', true)", [role, workspace])
    if (role === 'workspace_reader') await db.query('INSERT INTO personnel_workspace_scopes VALUES ($1, $2, $3)', [userId, role, workspace])
  }
  for (const [index, ownerId, scope] of [[0, uuid(10), 'regular'], [1, uuid(10), 'regular'], [2, uuid(11), 'regular'], [3, uuid(10), 'test']] as const) {
    const fields = index === 0 ? { SKU: '报价000', 产品图片: [attachment], 银价: 0, 版费: 0, 业务员: [{ union_id: 'export-sales' }], 旧系统ID: '000029' } : { SKU: '报价00' + index }
    await db.query("INSERT INTO quotes (id, owner_id, feishu_record_id, status, payload, created_at) VALUES ($1, $2, $3, 'approved', $4, $5)",
      [uuid(100 + index), ownerId, index === 1 ? null : 'recFixtureQuote' + index, { fields, ...(scope === 'test' ? { testRecordOwnerUnionId: testOwner } : {}) }, time])
    await db.query('INSERT INTO quote_list_positions (quote_id, position) VALUES ($1, $2)', [uuid(100 + index), index + 1])
  }
  await db.query("INSERT INTO quote_calculations (quote_id, version, result_amount, inputs, rule_version) VALUES ($1, 1, 0, '{}', 'test')", [uuid(100)])
  for (const [module, id, businessId] of [['quotation', 100, quoteBusinessId], ['labor', 300, laborBusinessId], ['contract', 400, contractBusinessId]] as const) {
    await db.query("INSERT INTO business_record_ids (module, record_id, business_date, serial, business_id) VALUES ($1, $2, '2026-12-29', 1, $3)", [module, uuid(id), businessId])
  }
  for (const index of [0, 1, 2, 3, 4]) {
    const fields = {
      SKU: '工费合同00' + index, 下单数量: 0, 产品图: [attachment], 生产要求: '第一行\n第二行',
      业务员: [{ union_id: 'export-sales' }], 关联报价ID: index === 0 ? 'recFixtureQuote0' : 'recUnresolved',
      修改供应商: '测试供应商', 供应商备注: '备注测试', 合同导出时间: time, 协作凭据: 'fixture-collaboration-value',
    }
    const payload = { fields, ...([2, 3].includes(index) ? { testRecordOwnerUnionId: testOwner } : {}), ...(index === 2 ? { srmPurchaserTrainingBatch: PURCHASER_TRAINING_BATCH } : {}) }
    await db.query(
      'INSERT INTO production_quotes (id, source_base_token, source_table_id, feishu_record_id, labor_status, contract_status, labor_type, supplier_name, effective_quoter_union_id, purchaser_union_id, payload) ' +
      "VALUES ($1, 'isolated', 'isolated', $2, $3, $4, '原始工费', '旧供应商', $5, $6, $7)",
      [uuid(200 + index), 'recFixtureLabor' + index, index === 1 ? '报价处理' : '审核通过', index === 0 ? '已下发' : '已变更',
        index >= 3 ? 'export-reader' : 'export-quoter', index === 4 ? 'export-reader' : 'export-buyer', payload],
    )
    await db.query('INSERT INTO labor_fee_confirmations (id, production_quote_id, final_price, final_plate_fee, sample_fee, updated_at) VALUES ($1, $2, $3, 0, 0, $4)',
      [uuid(300 + index), uuid(200 + index), index === 1 ? null : 0, time])
    await db.query('INSERT INTO supplier_contracts (id, production_quote_id, status, supplier_name, payload, updated_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [uuid(400 + index), uuid(200 + index), index === 0 ? '已下发' : '已变更', '旧供应商', { archiveFile: 'fixture-archive.xlsx' }, time])
  }
  await db.query("INSERT INTO contract_export_items (export_id, contract_id, production_quote_id, previous_status, next_status) VALUES ($1, $2, $3, '已变更', '已下发')", [uuid(500), uuid(400), uuid(200)])

  // The lists run concurrent queries. Serialize them on the private connection.
  let pending: Promise<unknown> = Promise.resolve()
  const query = (sql: string, values?: unknown[]) => {
    const result = pending.then(() => db.query(sql, values))
    pending = result.catch(() => undefined)
    return result
  }
  const pool = { query } as unknown as Pool
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'export_test' })
  await registerQuoteListRoutes(app, config, pool)
  await registerLaborListRoutes(app, config, pool)
  await registerWorkspaceCustomExportRoutes(app, config, pool)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const get = (path: string, who: string) => fetch(url + path, { headers: { cookie: 'export_test=' + who } })
  const post = (workspace: WorkspaceCustomExportKind, who: string, recordIds: string[], fields: string[], scope = 'regular') => fetch(url + WORKSPACE_CUSTOM_EXPORT_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(who ? { cookie: 'export_test=' + who } : {}) },
    body: JSON.stringify({ workspace, scope, recordIds, fields }),
  })
  return { db, get, post }
}

async function readExcel(response: Response, sheetName: string) {
  if (!response.ok) assert.fail(String(response.status) + ' ' + await response.text())
  assert.match(response.headers.get('content-type') ?? '', /spreadsheetml/)
  const fileName = response.headers.get('content-disposition')?.split("filename*=UTF-8''")[1] ?? ''
  assert.match(decodeURIComponent(fileName), new RegExp('^' + sheetName + '自定义导出_\\d{8}\\.xlsx$'))
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as never)
  assert.equal(workbook.creator, '尚达 PCM')
  assert.equal(workbook.worksheets.length, 1)
  const sheet = workbook.getWorksheet(sheetName)
  assert.ok(sheet)
  return sheet
}

async function expectError(response: Response, status: number, error: string) {
  const payload = await response.json()
  assert.equal(response.status, status, JSON.stringify(payload))
  assert.equal(payload.error, error)
  assert.equal(response.headers.get('content-disposition'), null)
}

function cells(sheet: ExcelJS.Worksheet, row: number, length: number) {
  return Array.from({ length }, (_, index) => sheet.getCell(row, index + 1).value)
}

async function readList(response: Response) {
  if (!response.ok) assert.fail(String(response.status) + ' ' + await response.text())
  return response.json()
}

test('workspace custom export downloads use list permissions and write the selected Excel cells', { skip: !connectionString }, async t => {
  const { db, get, post } = await fixture(t)
  const forbidden = 'workspace_custom_export_record_forbidden'
  await t.test('quotation preserves selections from separate pages, numeric zeros, and safe file names', async () => {
    const selected: string[] = []
    for (const page of [2, 1]) {
      const reply = await readList(await get('/api/quotes?sortField=sku&sortDirection=asc&pageSize=1&page=' + page, 'export-sales'))
      assert.equal(reply.total, 2)
      assert.equal(reply.quotes.length, 1)
      const [record] = reply.quotes
      selected.push(record.feishuRecordId || record.localId)
    }
    assert.deepEqual(selected, [uuid(101), 'recFixtureQuote0'])
    const fields = ['sku', 'legacySystemId', 'image', 'salesperson', 'status', 'metalPrice', 'designFees', 'purchaseCost', 'submittedAt']
    const sheet = await readExcel(await post('quotation', 'export-sales', selected, fields), '报价')
    assert.deepEqual(cells(sheet, 1, fields.length), ['SKU', '原报价单号', '产品图', '业务员', '状态', '金/银价', '版费/画图费', '采购成本', '创建时间'])
    assert.deepEqual(cells(sheet, 2, fields.length), ['报价001', null, null, null, '报价已通过', null, null, null, '2026-12-29 00:02:03'])
    assert.deepEqual(cells(sheet, 3, fields.length), ['报价000', '000029', '测试产品图.png', '测试业务员', '报价已通过', '银价 0', '版费 0', 0, '2026-12-29 00:02:03'])
    await expectError(await post('quotation', 'export-sales', [...selected, 'recFixtureQuote2'], fields), 403, forbidden)
    await expectError(await post('quotation', 'export-sales', [...selected, 'recFixtureQuote3'], fields), 403, forbidden)
    await expectError(await post('quotation', 'export-sales', ['recFixtureQuote3'], fields, 'test'), 403, 'test_record_scope_forbidden')
    await expectError(await post('quotation', '', selected, fields), 401, 'unauthenticated')
    await expectError(await post('quotation', 'export-reader', selected, fields), 403, 'workspace_custom_export_forbidden')
  })

  await t.test('labor exports records in progress and approved and enforces the latest assignment', async () => {
    const list = await readList(await get('/api/labor-fee-confirmations?sortField=sku&sortDirection=desc', 'export-quoter'))
    const selectedIds = list.records.map((record: { id: string }) => record.id)
    assert.deepEqual(selectedIds, [uuid(301), uuid(300)])
    const fields = ['recordId', 'sku', 'laborStatus', 'supplier', 'image', 'relatedQuoteId', 'productionRequirements', 'quantity', 'salesperson', 'quoter', 'finalAmount', 'finalPlateFee', 'sampleFee']
    const sheet = await readExcel(await post('labor', 'export-quoter', selectedIds, fields), '工费')
    assert.deepEqual(cells(sheet, 1, fields.length), ['单据编号', 'SKU', '状态', '供应商', '产品图', '关联报价', '生产要求', '下单数量', '业务员', '报价员', '核定工费', '供应商版费', '样品费'])
    assert.deepEqual(cells(sheet, 2, fields.length), [null, '工费合同001', '工费核算中', '测试供应商', '测试产品图.png', null, '第一行\n第二行', 0, '测试业务员', '测试报价员', null, 0, 0])
    assert.deepEqual(cells(sheet, 3, fields.length), [laborBusinessId, '工费合同000', '工费已通过', '测试供应商', '测试产品图.png', quoteBusinessId, '第一行\n第二行', 0, '测试业务员', '测试报价员', 0, 0, 0])
    await db.query("UPDATE production_quotes SET effective_quoter_union_id = 'export-reader' WHERE id = $1", [uuid(201)])
    await expectError(await post('labor', 'export-quoter', [uuid(300), uuid(301)], fields), 403, forbidden)
    await expectError(await post('labor', 'export-quoter', [uuid(300), uuid(302)], fields), 403, forbidden)
    await expectError(await post('labor', 'export-quoter', [uuid(302)], fields, 'test'), 403, 'test_record_scope_forbidden')
    await expectError(await post('labor', 'export-sales', [uuid(300)], fields), 403, 'labor_workspace_forbidden')
  })

  await t.test('contract exports list data to read-only roles and limits purchaser training scope', async () => {
    const list = await readList(await get('/api/supplier-contracts?sortField=sku&sortDirection=asc', 'export-reader'))
    assert.equal(list.canIssueContracts, false)
    assert.deepEqual(list.records.map((record: { id: string }) => record.id), [uuid(400), uuid(404)])
    const fields = ['recordId', 'sku', 'contractStatus', 'supplier', 'image', 'quoter', 'purchaser', 'quantity', 'finalPrice', 'finalPlateFee', 'exportedAt']
    const sheet = await readExcel(await post('contract', 'export-reader', [list.records[0].id], fields), '合同')
    assert.deepEqual(cells(sheet, 1, fields.length), ['单据编号', 'SKU', '流程状态', '供应商', '产品图', '报价员', '采购员', '下单数量', '核定工费', '供应商版费', '合同下发时间'])
    assert.deepEqual(cells(sheet, 2, fields.length), [contractBusinessId, '工费合同000', '变更已重发', '测试供应商', '测试产品图.png', '测试报价员', '测试采购员', 0, 0, 0, '2026-12-29 00:02:03'])
    for (const field of ['supplierCode', 'archiveFile']) {
      await expectError(await post('contract', 'export-reader', [uuid(400)], [field]), 400, 'workspace_custom_export_fields_invalid')
    }
    await expectError(await post('contract', 'export-reader', [uuid(400)], ['recordId', 'recordId']), 400, 'workspace_custom_export_fields_invalid')
    await expectError(await post('contract', 'export-reader', [uuid(400), uuid(401)], fields), 403, forbidden)
    await expectError(await post('contract', 'export-reader', [uuid(402)], fields, 'test'), 403, 'test_record_scope_forbidden')
    await expectError(await post('contract', 'export-buyer', [uuid(400), uuid(404)], fields), 403, forbidden)
    await expectError(await post('contract', 'export-buyer', [uuid(400), uuid(402)], fields), 403, forbidden)
    await expectError(await post('contract', 'export-buyer', [uuid(402), uuid(403)], fields, 'test'), 403, forbidden)
    const buyerList = await readList(await get('/api/supplier-contracts?scope=test', 'export-buyer'))
    const trainingIds = buyerList.records.map((record: { id: string }) => record.id)
    assert.deepEqual(trainingIds, [uuid(402)])
    const training = await readExcel(await post('contract', 'export-buyer', trainingIds, fields, 'test'), '合同')
    assert.deepEqual(cells(training, 2, 4), [null, '工费合同002', '变更待下发', '测试供应商'])
    const ownerTest = await readExcel(await post('contract', testOwner, [uuid(403)], ['sku'], 'test'), '合同')
    assert.equal(ownerTest.getCell('A2').value, '工费合同003')
    const states = await db.query('SELECT status FROM supplier_contracts ORDER BY id')
    assert.deepEqual(states.rows.map(({ status }) => status), ['已下发', '已变更', '已变更', '已变更', '已变更'])
    assert.equal((await db.query('SELECT count(*)::int AS total FROM contract_export_items')).rows[0].total, 1)
    assert.equal((await db.query('SELECT count(*)::int AS total FROM contract_export_records')).rows[0].total, 0)
  })
})
