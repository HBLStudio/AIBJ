import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerContractFieldSaveRoute } from './contract-field-save.js'
import { registerContractReadRoutes } from './contract-read.js'
import { contractFieldSaveToken } from './contract-field-policy.js'
import { loadVisibleContractRow } from './contract-access.js'
import { getContractWorkspaceRoles, getWorkspaceRoles } from './labor-workspace-access.js'
import { mapLaborDetail } from './labor-workspace-map.js'
import { laborConfirmedAmountSql, laborFinalPlateFeeSql } from './labor-list-query.js'
import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { setTimeout as delay } from 'node:timers/promises'
import { applyLaborAction } from './labor-actions.js'
import { persistAndIssueContractExport } from './contract-export-commit.js'
import { increaseLaborFee } from './labor-increase.js'

const connectionString = process.env.TEST_DATABASE_URL
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('isolated PostgreSQL contract-only editor persists source values, protects stale/cleared data and rolls back failed audit', { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && /test/.test(target.pathname))
  const db = new Client({ connectionString, statement_timeout: 10000 })
  await db.connect()
  t.after(() => db.end())
  await db.query('CREATE SCHEMA contract_scope_roles')
  await db.query('SET search_path TO contract_scope_roles, public')
  for (const table of [
    'users', 'auth_sessions', 'roles', 'role_assignments', 'personnel_workspace_scopes', 'permission_policies',
    'quotes', 'quote_calculations', 'business_record_ids', 'production_orders', 'production_quotes',
    'labor_fee_confirmations', 'supplier_contracts', 'labor_save_records', 'contract_save_records', 'audit_logs',
  ]) await db.query(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS)`)
  const columns = (await db.query(`SELECT attname FROM pg_attribute
    WHERE attrelid='labor_fee_confirmations'::regclass AND attnum>0 AND NOT attisdropped`)).rows.map(r => r.attname)
  assert.ok(columns.includes('snapshot'))
  assert.ok(!columns.includes('payload'))
  await db.query('INSERT INTO users (id, feishu_union_id, name, is_active, gray_enabled) VALUES ($1, $2, $3, true, false)', [id(1), 'editor', '合同编辑'])
  await db.query('INSERT INTO roles (id, code, name) VALUES ($1, $2, $2)', [id(2), 'workspace_editor'])
  await db.query('INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $2, true)', [id(1), id(2)])
  await db.query('INSERT INTO personnel_workspace_scopes VALUES ($1, $2, $3)', [id(1), 'workspace_editor', 'contract'])
  await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('workspace_editor', 'contract', 'workspace.access', 'allow', true),
      ('workspace_editor', 'contract', 'contract.save', 'allow', true)`)
  await db.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ('test-session', 'editor', '合同编辑', now() + interval '1 day')")
  await db.query(`INSERT INTO production_quotes (id, source_base_token, source_table_id, payload, labor_status, contract_status, effective_quoter_union_id, purchaser_union_id)
    VALUES ($1, 'isolated', 'local', '{"fields":{"生产要求":"原要求","工费":88,"给供应商的版费":99}}', '审核通过', '已下发', 'other', 'other')`, [id(3)])
  await db.query('INSERT INTO labor_fee_confirmations (id, production_quote_id, final_price, final_plate_fee, version) VALUES ($1, $2, 2.345, 3, 1)', [id(4), id(3)])
  await db.query("INSERT INTO supplier_contracts (id, production_quote_id, status, payload, supplier_name) VALUES ($1, $2, '已下发', '{}', '测试供应商')", [id(5), id(3)])
  const pool = { query: db.query.bind(db), connect: async () => ({ query: db.query.bind(db), release() {} }) } as unknown as Pool
  const session = { userId: id(1), unionId: 'editor' }
  assert.equal((await getWorkspaceRoles(pool, session)).size, 0)
  const roles = await getContractWorkspaceRoles(pool, session)
  const read = () => loadVisibleContractRow(pool, id(5), roles, 'editor')
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  await registerContractFieldSaveRoute(app, config, pool)
  await registerContractReadRoutes(app, config, pool)
  const save = (fields: Record<string, unknown>, fieldSaveToken: string) => app.inject({
    method: 'PUT', url: `/api/supplier-contracts/${id(5)}`, headers: { cookie: 'test_session=test-session' },
    payload: { fields, fieldSaveToken },
  })
  const first = (await read())!
  let response = await save({ 最终价格: '0.01667', 生产要求: '已保存' }, contractFieldSaveToken(first))
  assert.equal(response.statusCode, 200, response.body)
  assert.equal((await db.query('SELECT final_price FROM labor_fee_confirmations')).rows[0].final_price, '0.017')
  assert.equal((await db.query('SELECT status FROM supplier_contracts')).rows[0].status, '已变更')
  assert.equal((await db.query('SELECT count(*)::int AS total FROM contract_save_records')).rows[0].total, 1)
  assert.equal((await save({ 最终价格: '7' }, contractFieldSaveToken(first))).statusCode, 409)
  response = await save({ 最终价格: '', 最终版费: '' }, contractFieldSaveToken((await read())!))
  assert.equal(response.statusCode, 200, response.body)
  const cleared = (await read())!
  assert.equal(mapLaborDetail(cleared).finalPrice, null)
  assert.equal(mapLaborDetail(cleared).finalPlateFee, null)
  const listAmounts = (await db.query(`SELECT ${laborConfirmedAmountSql} AS price, ${laborFinalPlateFeeSql} AS plate
    FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id`)).rows[0]
  assert.deepEqual(listAmounts, { price: null, plate: null })
  for (const table of ['production_quotes']) {
    await db.query(`UPDATE ${table} SET payload = payload || $1::jsonb`, [JSON.stringify({ [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID })])
    assert.equal(await read(), null, `${table}: contract editing scope must not expose test records`)
    assert.equal((await save({ 最终价格: '8' }, contractFieldSaveToken(cleared))).statusCode, 404)
    assert.equal((await db.query('SELECT final_price FROM labor_fee_confirmations')).rows[0].final_price, null)
    await db.query(`UPDATE ${table} SET payload = payload - $1::text`, [TEST_RECORD_OWNER_FIELD])
  }
  await db.query("ALTER TABLE contract_save_records ADD CHECK (action <> 'contract.fields.save') NOT VALID")
  response = await save({ 最终价格: '9' }, contractFieldSaveToken(cleared))
  assert.equal(response.statusCode, 500)
  assert.equal((await db.query('SELECT final_price FROM labor_fee_confirmations')).rows[0].final_price, null)
  await db.query('ALTER TABLE contract_save_records DROP CONSTRAINT contract_save_records_action_check')
  const blocker = new Client({ connectionString, statement_timeout: 10000 })
  await blocker.connect()
  t.after(() => blocker.end())
  await blocker.query('SET search_path TO contract_scope_roles, public')
  const backendPid = (await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
  async function whileWaiting<T>(table: 'supplier_contracts' | 'production_quotes', run: () => Promise<T>, revoke: () => Promise<unknown>) {
    await blocker.query('BEGIN')
    await blocker.query(`SELECT id FROM ${table} WHERE id=$1 FOR UPDATE`, [table === 'supplier_contracts' ? id(5) : id(3)])
    const pending = run()
    void pending.catch(() => undefined)
    try {
      let waiting = false
      for (let attempt = 0; attempt < 100; attempt++) {
        waiting = (await blocker.query('SELECT cardinality(pg_blocking_pids($1)) > 0 AS waiting', [backendPid])).rows[0].waiting
        if (waiting) break
        await delay(10)
      }
      assert.equal(waiting, true, 'the actual operation must be waiting for a PostgreSQL business lock')
      await revoke()
      await blocker.query('COMMIT')
      return await pending
    } finally {
      await blocker.query('ROLLBACK')
      await pending.catch(() => undefined)
    }
  }
  await t.test('real contract lock wait followed by editor scope revocation rejects saving without source writes', async () => {
    const token = contractFieldSaveToken((await read())!)
    const before = (await db.query('SELECT final_price, version FROM labor_fee_confirmations')).rows[0]
    const result = await whileWaiting('supplier_contracts', async () => save({ 最终价格: '123' }, token),
      () => blocker.query('DELETE FROM personnel_workspace_scopes'))
    assert.equal(result.statusCode, 403, result.body)
    assert.deepEqual((await db.query('SELECT final_price, version FROM labor_fee_confirmations')).rows[0], before)
    await db.query('INSERT INTO personnel_workspace_scopes VALUES ($1, $2, $3)', [id(1), 'workspace_editor', 'contract'])
  })
  for (const [n, role, workspace, action] of [
    [6, 'quoter', 'labor', 'labor.urgent'], [7, 'purchaser', 'contract', 'contract.export'],
    [8, 'workspace_reader', 'contract', 'workspace.access'],
  ] as const) {
    await db.query('INSERT INTO roles (id, code, name) VALUES ($1, $2, $2)', [id(n), role])
    await db.query('INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $2, true)', [id(1), id(n)])
    await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
      VALUES ($1,$2,'workspace.access','allow',true), ($1,$2,$3,'allow',true)`, [role, workspace, action])
  }
  await db.query('INSERT INTO personnel_workspace_scopes VALUES ($1,$2,$3)', [id(1), 'workspace_reader', 'contract'])
  await db.query('UPDATE role_assignments SET is_active=false WHERE role_id=$1', [id(2)])
  await db.query("UPDATE production_quotes SET effective_quoter_union_id='editor', purchaser_union_id='editor'")
  await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('quoter','labor','labor.increase_labor','allow',true)`)
  for (const kind of ['labor', 'contract', 'increase'] as const) {
    await t.test(`real ${kind} lock wait followed by job revocation leaves reader unable to perform workflow`, async () => {
      await db.query("UPDATE production_quotes SET labor_status='审核通过'")
      const current = (await read())!
      await db.query("UPDATE production_quotes SET labor_status=$1", [kind === 'labor' ? '老板审核' : '审核通过'])
      const jobId = kind === 'contract' ? id(7) : id(6)
      const otherId = kind === 'contract' ? id(6) : id(7)
      await db.query('UPDATE role_assignments SET is_active=false WHERE role_id=$1', [otherId])
      await db.query('UPDATE role_assignments SET is_active=true WHERE role_id=$1', [jobId])
      const before = (await db.query('SELECT labor_status, contract_status FROM production_quotes')).rows[0]
      await assert.rejects(() => whileWaiting('production_quotes', async () => kind === 'labor'
        ? applyLaborAction(pool, { ...current, id: id(4) }, { ...session, name: '合同编辑' }, 'urgent', '', { roles: ['quoter', 'workspace_reader'] })
        : kind === 'increase' ? increaseLaborFee(pool, { ...current, id: id(4) }, session, ['quoter', 'workspace_reader'])
          : persistAndIssueContractExport(pool, config,
          { ...session, roles: new Set(['purchaser', 'workspace_reader']) }, [current],
          { buffer: Buffer.from('isolated contract'), fileName: 'isolated.xlsx' }, new Date()),
      () => blocker.query('UPDATE role_assignments SET is_active=false WHERE role_id=$1', [jobId])),
      new RegExp(kind === 'contract' ? 'contract_export_forbidden' : 'labor_action_forbidden'))
      assert.deepEqual((await db.query('SELECT labor_status, contract_status FROM production_quotes')).rows[0], before)
      assert.equal((await db.query('SELECT urgent_at FROM labor_fee_confirmations')).rows[0].urgent_at, null)
    })
  }
  await db.query('UPDATE role_assignments SET is_active=true WHERE role_id=$1', [id(2)])
  await db.query("UPDATE production_quotes SET labor_status='审核通过'")
  if (process.env.AIBJ_CONTRACT_BROWSER_TEST === '1') {
    const { chromium, expect } = await import('@playwright/test')
    const { createServer } = await import('vite')
    const { resolve } = await import('node:path')
    const { mkdir } = await import('node:fs/promises')
    const previousE2eMode = process.env.AIBJ_E2E_MODE
    process.env.AIBJ_E2E_MODE = '1'
    const web = await createServer({
      root: resolve('web'), configFile: resolve('web/vite.config.ts'),
      server: { port: 0, strictPort: false },
    })
    t.after(async () => { await web.close(); process.env.AIBJ_E2E_MODE = previousE2eMode })
    await web.listen()
    const webAddress = web.httpServer!.address()
    assert.ok(webAddress && typeof webAddress !== 'string')
    const apiAddress = await app.listen({ host: '127.0.0.1', port: 0 })
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    t.after(() => browser.close())
    await mkdir('.tmp/contract-real-browser', { recursive: true })
    for (const width of [1440, 900]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === `/api/supplier-contracts/${id(5)}`) {
          const result = await route.fetch({
            url: `${apiAddress}${url.pathname}${url.search}`,
            headers: { ...route.request().headers(), cookie: 'test_session=test-session' },
          })
          return route.fulfill({ response: result })
        }
        const body = url.pathname === '/api/auth/me' ? { user: {
          unionId: 'editor', name: '合同编辑', roles: [{ code: 'workspace_editor', name: '可编辑' }],
          workspaceScopes: { read: [], edit: ['contract'] },
        } } : url.pathname.endsWith('/detail-rows') ? { initialized: true, rows: [], calculation: null }
          : { records: [], comments: [], notifications: [], total: 0, unread: 0 }
        return route.fulfill({ json: body })
      })
      await page.goto(`http://127.0.0.1:${webAddress.port}/supplier-contracts/${id(5)}`)
      const requirements = page.getByRole('textbox', { name: '生产要求', exact: true })
      const price = page.getByLabel('最终价格', { exact: true })
      const plate = page.getByLabel('最终版费', { exact: true })
      await requirements.fill(`真实浏览器保存-${width}`)
      await price.fill('0')
      await plate.fill('1.25')
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
      assert.deepEqual((await db.query('SELECT final_price, final_plate_fee FROM labor_fee_confirmations')).rows[0],
        { final_price: '0.000', final_plate_fee: '1.25' })
      assert.equal((await db.query("SELECT payload #>> '{fields,生产要求}' AS requirements FROM production_quotes")).rows[0].requirements, `真实浏览器保存-${width}`)
      await page.reload()
      await expect(requirements).toHaveValue(`真实浏览器保存-${width}`)
      await expect(price).toHaveValue('0.000')
      await price.fill('9')
      await db.query("UPDATE production_quotes SET payload = jsonb_set(payload, '{fields,生产要求}', '\"并发新要求\"')")
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await expect(page.getByRole('alert')).toContainText('关联资料已变化')
      await expect(price).toHaveValue('9')
      assert.equal((await db.query('SELECT final_price FROM labor_fee_confirmations')).rows[0].final_price, '0.000')
      await page.getByRole('button', { name: '读取最新资料并保留草稿', exact: true }).click()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await price.fill('')
      await plate.fill('')
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
      assert.equal((await db.query('SELECT final_price FROM labor_fee_confirmations')).rows[0].final_price, null)
      await page.screenshot({ path: `.tmp/contract-real-browser/saved-${width}.png`, fullPage: true })
      await page.close()
    }
  }
  await db.query('DELETE FROM personnel_workspace_scopes')
  assert.equal((await save({ 最终价格: '1' }, contractFieldSaveToken(cleared))).statusCode, 403)
})
