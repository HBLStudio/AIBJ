import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client, Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { registerLaborLinkQuoteRoutes } from '../src/labor-link-quote.js'
import { registerLaborSyncRoutes } from '../src/labor-sync-routes.js'
import { registerNewQuoteWorkspaceRoutes } from '../src/new-quote-workspaces.js'

export const owner = TEST_RECORD_OWNER_UNION_ID
export const other = 'on_transfer_other_admin'
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const postgresOnly = { skip: !process.env.TEST_DATABASE_URL }

export async function transferFixture(t: TestContext) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /test/.test(url.pathname))
  const admin = new Client({ connectionString: url.toString() })
  await admin.connect()
  const schema = `transfer_${randomUUID().replaceAll('-', '')}`
  await admin.query(`CREATE SCHEMA ${schema}`)
  const pool = new Pool({
    connectionString: url.toString(), max: 6, statement_timeout: 10000,
    options: `-c search_path=${schema},public`, application_name: schema,
  })
  t.after(async () => {
    await pool.end()
    await admin.query(`DROP SCHEMA ${schema} CASCADE`)
    await admin.end()
  })
  for (const table of [
    'users', 'auth_sessions', 'roles', 'role_assignments', 'personnel_workspace_scopes', 'permission_policies',
    'quotes', 'quote_calculations', 'quote_detail_sets', 'business_record_ids', 'production_orders', 'production_quotes',
    'labor_fee_confirmations', 'supplier_contracts', 'labor_detail_sets', 'labor_save_records',
    'quote_comments', 'quote_comment_attachments', 'labor_comments', 'labor_comment_attachments', 'file_assets', 'audit_logs', 'reference_records',
  ]) await pool.query(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING ALL)`)
  for (const [index, role] of ['super_admin', 'quoter', 'design_dev', 'workspace_reader', 'workspace_editor'].entries()) {
    await pool.query('INSERT INTO roles (id, code, name) VALUES ($1,$2,$2)', [uuid(10 + index), role])
    for (const action of ['workspace.access', 'labor.save', 'labor.related_quote.link']) {
      await pool.query(`INSERT INTO permission_policies(role_code,workspace,action_key,effect,is_published)
        VALUES($1,'labor',$2,'allow',true)`, [role, action])
    }
  }
  for (const [index, person] of [owner, other, 'on_transfer_worker', 'on_transfer_design'].entries()) {
    await pool.query('INSERT INTO users(id,feishu_union_id,name,is_active,gray_enabled) VALUES($1,$2,$2,true,true)', [uuid(1 + index), person])
    await pool.query(`INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES($1,$1,$1,now()+interval '1 day')`, [person])
    await pool.query('INSERT INTO role_assignments(user_id,role_id,is_active) VALUES($1,$2,true)', [uuid(1 + index), uuid(index < 2 ? 10 : index === 2 ? 11 : 12)])
  }
  const assign = async (person: string, roles: string[]) => {
    const userId = (await pool.query('SELECT id FROM users WHERE feishu_union_id=$1', [person])).rows[0].id
    await pool.query('DELETE FROM role_assignments WHERE user_id=$1', [userId])
    await pool.query('DELETE FROM personnel_workspace_scopes WHERE user_id=$1', [userId])
    for (const role of roles) {
      await pool.query('INSERT INTO role_assignments(user_id,role_id,is_active) SELECT $1,id,true FROM roles WHERE code=$2', [userId, role])
      if (role.startsWith('workspace_')) await pool.query('INSERT INTO personnel_workspace_scopes(user_id,role_code,workspace) VALUES($1,$2,$3)', [userId, role, 'labor'])
    }
  }
  for (const index of [0, 1, 2, 3, 4, 5]) {
    const marked = index === 2 || index === 3 || index === 5
    const sample = index >= 4
    const fields = {
      SKU: sample ? 'SAMPLE-MATCH' : `TRANSFER-${index}`, 材质: 'S925', 款式: '吊坠',
      倒模重量: marked ? '9' : '2', 生产要求: marked ? '测试要求' : '正式要求',
      订单类型: [sample ? '样品' : '大货'], 业务员: [{ id: 'on_transfer_design', id_type: 'union_id' }],
      报价员: [{ id: 'on_transfer_worker', id_type: 'union_id' }],
    }
    await pool.query(`INSERT INTO production_quotes(id,payload,labor_status,contract_status,source_base_token,source_table_id,effective_quoter_union_id)
      VALUES($1,$2,$3,'未下发','scope-test','scope-test','on_transfer_worker')`,
    [uuid(100 + index), { fields, ...(marked ? { testRecordOwnerUnionId: owner } : {}) }, sample ? '审核通过' : '报价处理'])
    await pool.query(`INSERT INTO labor_fee_confirmations(id,production_quote_id,snapshot,status,final_price,final_amount,updated_at)
      VALUES($1,$2,'{"business":"original"}',$3,$4,$4,now()+$5*interval '1 second')`,
    [uuid(200 + index), uuid(100 + index), sample ? '审核通过' : '报价处理', marked ? 99 : 11, index])
    await pool.query(`INSERT INTO labor_detail_sets(labor_fee_confirmation_id,version,rows) VALUES($1,1,'[]')`, [uuid(200 + index)])
  }
  for (const [index, marked] of [[0, false], [1, true]] as const) {
    await pool.query(`INSERT INTO quotes(id,owner_id,feishu_record_id,status,payload)
      VALUES($1,$2,$3,'approved',$4)`, [uuid(300 + index), uuid(3), `rec-transfer-${index}`,
    { fields: { SKU: marked ? 'TEST-QUOTE' : 'FORMAL-QUOTE', 产品描述: marked ? '测试描述' : '正式描述' }, ...(marked ? { testRecordOwnerUnionId: owner } : {}) }])
  }
  const app = Fastify({ logger: false })
  t.after(() => app.close())
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  registerLaborLinkQuoteRoutes(app, config, pool)
  registerLaborSyncRoutes(app, config, pool)
  await registerNewQuoteWorkspaceRoutes(app, config, pool)
  const request = (path: string, person = owner, body?: Record<string, unknown>) => app.inject({
    method: body === undefined ? 'GET' : 'POST', url: `/api/labor-fee-confirmations/${path}`,
    headers: { cookie: `test_session=${person}` }, ...(body === undefined ? {} : { payload: body }),
  })
  const mark = async (table: 'quotes' | 'production_quotes', id: string, db: Pick<Pool, 'query'> = pool) =>
    db.query(`UPDATE ${table} SET payload=payload||$2::jsonb WHERE id=$1`, [id, JSON.stringify({ testRecordOwnerUnionId: owner })])
  const waitForLock = async () => {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const result = await admin.query(`SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'`, [schema])
      if (result.rowCount) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('the real route must wait on the held source row lock')
  }
  const installBusinessTriggers = async () => {
    const triggers = await admin.query<{ definition: string }>(
      `SELECT pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE NOT tgisinternal
        AND tgrelid IN ('public.production_quotes'::regclass,'public.production_orders'::regclass)
        AND tgname IN ('production_quotes_roster_purchaser','zz_aibj_labor_preserve_test','aibj_labor_propagate_test',
          'production_orders_roster_purchaser','zz_aibj_orders_preserve_test','aibj_orders_propagate_test')`,
    )
    assert.equal(triggers.rows.length, 6)
    for (const row of triggers.rows) await pool.query(row.definition.replace(' ON public.', ` ON ${schema}.`))
  }
  return { app, pool, request, assign, mark, waitForLock, installBusinessTriggers }
}
