import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import type { TestContext } from 'node:test'
import { Client, Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { loadConfig } from '../../shared/config.js'
import { registerFeishuAuth } from '../src/feishu-auth.js'
import { registerAdminMetricsRoutes } from '../src/admin-metrics.js'
import { registerQuoteWorkflowRoutes } from '../src/quote-workflow.js'
import { uuid, other } from './test-record-bypass.js'

export async function permissionLockFixture(t: TestContext) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  assert.match(url.pathname, /test/i)
  const schema = 'permission_review_' + randomUUID().replaceAll('-', '')
  const administrator = new Client({ connectionString: url.href })
  await administrator.connect()
  await administrator.query(`CREATE SCHEMA ${schema}`)
  const tables = ['users', 'roles', 'role_assignments', 'auth_sessions', 'permission_policies', 'jobs',
    'quotes', 'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts',
    'notifications', 'outbox_messages', 'feishu_record_links', 'feishu_sync_records',
    'contract_export_records', 'contract_export_items', 'audit_logs', 'personnel_workspace_scopes',
    'data_table_grants', 'data_permission_managers', 'business_record_ids',
    'quote_quoter_access', 'quote_detail_sets', 'quote_comments', 'quote_save_records', 'system_settings',
    'production_order_comments', 'quote_calculations', 'file_assets']
  for (const table of tables) await administrator.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING DEFAULTS)`)
  for (const table of ['quote_urgent_daily_usage', 'silver_price_requests', 'silver_price_periods',
    'production_order_requests', 'quote_copy_requests', 'manual_production_order_import_requests',
    'design_dev_order_requests']) {
    await administrator.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  for (const table of ['notifications', 'outbox_messages', 'jobs', 'quote_quoter_access']) {
    await administrator.query(`DROP TABLE ${schema}.${table}`)
    await administrator.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  url.searchParams.set('options', `-c search_path=${schema},pg_catalog -c statement_timeout=8000`)
  url.searchParams.set('application_name', schema)
  const pool = new Pool({ connectionString: url.href, max: 6 })
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'permission_lock' })
  const app = Fastify({ logger: false })
  t.after(async () => {
    await app.close()
    await pool.end()
    await administrator.query(`DROP SCHEMA ${schema} CASCADE`)
    await administrator.end()
  })
  await app.register(cookie)
  await app.register(multipart)
  await registerFeishuAuth(app, config, pool)
  await registerAdminMetricsRoutes(app, config, pool)
  await registerQuoteWorkflowRoutes(app, config, pool)
  await pool.query("INSERT INTO users(id,feishu_union_id,name) VALUES($1,$2,'管理员')", [uuid(2), other])
  await pool.query("INSERT INTO roles(id,code,name) VALUES($1,'super_admin','超级管理员')", [uuid(3)])
  await pool.query('INSERT INTO role_assignments(user_id,role_id) VALUES($1,$2)', [uuid(2), uuid(3)])
  await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
    VALUES('operations','super_admin','workspace.access','allow',true)`)
  await pool.query(`INSERT INTO auth_sessions(id,union_id,name,expires_at)
    VALUES('session',$1,'管理员',now()+interval '1 hour')`, [other])
  const request = (url: string, payload?: unknown) => app.inject({
    url, method: 'POST', cookies: { permission_lock: 'session' }, ...(payload === undefined ? {} : { payload: payload as object }),
  })
  const waitForLock = async () => {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      const result = await administrator.query(`SELECT 1 FROM pg_stat_activity
        WHERE application_name=$1 AND wait_event_type='Lock'`, [schema])
      if (result.rows.length) return
      await setTimeout(10)
    }
    assert.fail('The actual route did not wait for the held database lock')
  }
  return { pool, request, waitForLock, app, config }
}
