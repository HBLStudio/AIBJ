import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionAssignmentDraftRoute } from './production-assignment-draft.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const row = () => ({ id, salesperson_union_id: 'sales-union', feishu_record_id: null, workflow_status: '待指派跟单员', order_type: '大货', payload: { orderQuantity: 30, needsCadConfirmation: false, needsMold: false }, void_status: null, shipped: null, remake_result: null })

async function fixture(options: { authenticated?: boolean; role?: string; owner?: string; status?: string; workflowChoicesDeferred?: boolean } = {}) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'sales-union', user_id: 'user-1', name: '测试业务员', acting_as_role: null }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: options.role ?? 'sales' }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [{ ...row(), salesperson_union_id: options.owner ?? 'sales-union', workflow_status: options.status ?? '待指派跟单员', payload: options.workflowChoicesDeferred ? { workflowChoicesDeferred: true } : row().payload }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerProductionAssignmentDraftRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), pool)
  return { app, queries, request: (body: unknown = { orderType: '大货', orderQuantity: 0, urgency: '紧急', needsCadConfirmation: false, needsProductImages: false, needsMold: true }) => app.inject({ method: 'PATCH', url: '/api/production-workspace/' + id + '/assignment-draft', headers: { cookie: 'test_session=test' }, payload: body }) }
}

test('inline assignment patches only the requested cell under the transaction and audit', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const response = await f.request({ inline: true, urgency: '紧急' })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.deepEqual(update.values?.[2], { ...row().payload, urgency: '紧急' })
  assert.ok(!update.sql.includes('workflow_status ='))
  assert.ok(f.queries.some(({ sql }) => sql.includes('production_order.save_assignment_draft')))
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
})

test('deferred workflow choices can be saved without a handler or stage advance', async (t) => {
  const f = await fixture({ workflowChoicesDeferred: true })
  t.after(() => f.app.close())
  const response = await f.request()
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.ok(!update.sql.includes('workflow_status'))
  assert.ok(!update.sql.includes('handler_union_id'))
  assert.deepEqual(update.values?.[2], { orderType: ['大货'], orderQuantity: 0, urgency: '紧急', needsCadConfirmation: false, needsProductImages: false, needsMold: true })
})

test('assignment draft rejects stale stages, other owners, expired sessions, roles, and malformed patches', async (t) => {
  for (const [options, expected] of [[{ status: '待提交CAD' }, 409], [{ owner: 'other' }, 404], [{ authenticated: false }, 401], [{ role: 'order_follower' }, 403]] as const) {
    const f = await fixture(options)
    t.after(() => f.app.close())
    assert.equal((await f.request({ inline: true, needsCadConfirmation: false })).statusCode, expected)
  }
  const f = await fixture()
  t.after(() => f.app.close())
  for (const body of [{ inline: true }, { inline: true, orderQuantity: '' }, { inline: true, workflow_status: '已完成' }]) assert.equal((await f.request(body)).statusCode, 400)
})

test('ordinary assignment drafts can update workflow choices more than once', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  for (const needsCadConfirmation of [true, false]) {
    const response = await f.request({ orderType: '大货', orderQuantity: 30, urgency: '正常交期', needsCadConfirmation, needsMold: needsCadConfirmation })
    assert.equal(response.statusCode, 200, response.body)
  }
  const updates = f.queries.filter(({ sql }) => sql.startsWith('UPDATE production_orders'))
  assert.equal(updates.length, 2)
  assert.equal((updates.at(-1)?.values?.[2] as Record<string, unknown>).needsCadConfirmation, false)
})

test('deferred choices cannot remain incomplete when explicitly confirmed', async (t) => {
  const f = await fixture({ workflowChoicesDeferred: true })
  t.after(() => f.app.close())
  const response = await f.request({ orderType: '大货', orderQuantity: 1, urgency: '正常交期' })
  assert.ok(response.statusCode >= 400)
  assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')))
})
