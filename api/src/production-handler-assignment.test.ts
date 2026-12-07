import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionHandlerAssignmentRoute } from './production-handler-assignment.js'
import { assignProductionHandler } from './production-order-assignment.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const row = () => ({ id, feishu_record_id: 'feishu-1', salesperson_union_id: 'sales-union', handler_union_id: null, workflow_status: '待指派跟单员', order_type: '大货', payload: { orderQuantity: 30, needsCadConfirmation: false, needsMold: false }, void_status: null, shipped: null, remake_result: null })

async function fixture(options: { role?: string; authenticated?: boolean; validHandler?: boolean; owner?: string; status?: string; failSave?: boolean; existingHandler?: string } = {}) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'sales-union', user_id: 'user-1', name: '测试业务员', acting_as_role: null }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: options.role ?? 'sales' }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [{ ...row(), handler_union_id: options.existingHandler ?? null, salesperson_union_id: options.owner ?? 'sales-union', workflow_status: options.status ?? '待指派跟单员' }] }
    if (sql.includes('SELECT u.name FROM users')) return { rows: options.validHandler === false ? [] : [{ name: '测试跟单员' }] }
    if (sql.startsWith('UPDATE production_orders') && options.failSave) throw new Error('database unavailable')
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerProductionHandlerAssignmentRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), pool)
  return { app, queries, request: (body: unknown = { handlerId: 'follower-union' }) => app.inject({ method: 'PATCH', url: '/api/production-workspace/' + id + '/handler-assignment', headers: { cookie: 'test_session=test' }, payload: body }) }
}

test('single handler assignment saves one row without advancing its workflow', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const response = await f.request()
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.equal(update.values?.[0], id)
  assert.equal(update.values?.[1], 'follower-union')
  assert.equal((update.values?.[2] as Record<string, unknown>).handlerId, 'follower-union')
  assert.ok(!update.sql.includes('workflow_status ='))
  const audit = f.queries.find(({ sql }) => sql.includes('production_order.save_handler'))
  assert.equal((audit?.values?.[4] as Record<string, unknown>).handler_union_id, 'follower-union')
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
})

test('setting follower to business owner saves directly into supplier confirmation without another assignment submit', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const response = await f.request({ handlerId: 'sales-union' })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.ok(update.sql.includes('workflow_status'))
  assert.ok(update.values?.includes('待确认供应商'))
  const audit = f.queries.find(({ sql }) => sql.includes('production_order.save_handler'))!
  assert.equal((audit.values?.[3] as Record<string, unknown>).workflow_status, '待指派跟单员', 'automatic completion must retain its starting stage')
  assert.equal((audit.values?.[4] as Record<string, unknown>).workflow_status, '待确认供应商')
})

test('single assignment rejects bulk payloads and invalid handlers', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  assert.equal((await f.request({ ids: [id], handlerId: 'follower-union', submit: false })).statusCode, 400)
  assert.equal((await f.request({ handlerId: '' })).statusCode, 400)
  assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')))
})

test('closed orders cannot be reassigned back into production', async (t) => {
  const f = await fixture({ status: '已结单' })
  t.after(() => f.app.close())
  const response = await f.request()
  assert.equal(response.statusCode, 409)
  assert.equal(response.json().error, 'production_order_action_forbidden')
  assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql === 'COMMIT'))
})

test('handler draft can clear a person without advancing and synchronizes empty personnel arrays', async (t) => {
  const f = await fixture({ existingHandler: 'old-handler' })
  t.after(() => f.app.close())
  const response = await f.request({ handlerId: null })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.equal(update.values?.[1], null)
  assert.equal((update.values?.[2] as Record<string, unknown>).handlerId, null)
  const audit = f.queries.find(({ sql }) => sql.includes('production_order.save_handler'))!
  assert.deepEqual(audit.values?.[3], { handler_union_id: 'old-handler', workflow_status: '待指派跟单员' })
  assert.equal((audit.values?.[4] as Record<string, unknown>).handler_union_id, null)
  assert.ok(!update.sql.includes('workflow_status ='))
  assert.ok(!f.queries.some(({ sql }) => sql.includes('SELECT u.name FROM users')))
  for (const table of ['production_quotes', 'labor_fee_confirmations', 'supplier_contracts']) {
    const linked = f.queries.find(({ sql }) => sql.startsWith('UPDATE ' + table))!
    assert.deepEqual(JSON.parse(String(linked.values?.[1])), { 跟单员: [] })
  }
  assert.ok(f.queries.some(({ sql, values }) => sql.includes('INSERT INTO outbox_messages') && JSON.stringify((values?.[1] as { fields: unknown }).fields) === JSON.stringify({ 跟单员: [] })))
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
})

test('handler clearing respects authorization, workflow and write rollback; submission still requires a handler', async (t) => {
  for (const [options, expected] of [[{ authenticated: false }, 401], [{ role: 'order_follower' }, 403], [{ owner: 'other' }, 404], [{ status: '待提交CAD' }, 409], [{ failSave: true }, 500]] as const) {
    const f = await fixture(options)
    t.after(() => f.app.close())
    assert.equal((await f.request({ handlerId: null })).statusCode, expected)
    assert.ok(!f.queries.some(({ sql }) => sql === 'COMMIT'))
  }
  const client = { query: async () => { throw new Error('unexpected query') } }
  await assert.rejects(assignProductionHandler(client as never, id, {}, { handlerId: null }, false), /production_order_handler_invalid/)
})

test('single assignment enforces login, role, ownership, and workflow stage', async (t) => {
  for (const [options, expected] of [[{ authenticated: false }, 401], [{ role: 'order_follower' }, 403], [{ owner: 'other-sales' }, 404], [{ status: '待提交CAD' }, 409]] as const) {
    const f = await fixture(options)
    t.after(() => f.app.close())
    assert.equal((await f.request()).statusCode, expected)
    assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')))
  }
})

test('single assignment rolls back an unavailable handler or failed database write', async (t) => {
  for (const [options, expected] of [[{ validHandler: false }, 400], [{ failSave: true }, 500]] as const) {
    const f = await fixture(options)
    t.after(() => f.app.close())
    assert.equal((await f.request()).statusCode, expected)
    assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
    assert.ok(!f.queries.some(({ sql }) => sql === 'COMMIT'))
  }
})
