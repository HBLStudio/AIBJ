import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerProductionBatchAssignmentRoute } from './production-batch-assignment.js'

const first = '10000000-0000-4000-8000-000000000001'
const second = '10000000-0000-4000-8000-000000000002'
const row = (id = first) => ({ id, business_id: 'SC-TEST', feishu_record_id: null, salesperson_union_id: 'sales-test', workflow_status: '待指派跟单员', order_type: '样品', payload: { origin: 'test', orderQuantity: 2, needsCadConfirmation: false } as Record<string, unknown> })

async function fixture(options: { rows?: ReturnType<typeof row>[]; role?: string; authenticated?: boolean; handler?: boolean; failSave?: boolean } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const query = async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'sales-test', user_id: 'sales-user', gray_enabled: true }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: options.role ?? 'sales' }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: options.rows ?? [row()] }
    if (sql.includes("r.code = 'order_follower'")) return { rows: options.handler === false ? [] : [{ name: '测试跟单员' }] }
    if (sql.startsWith('UPDATE production_orders') && options.failSave) throw new Error('database unavailable')
    return { rows: [] }
  }
  const app = Fastify()
  await app.register(cookie)
  await registerProductionBatchAssignmentRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), { query, connect: async () => ({ query, release: () => undefined }) } as never)
  const request = (submit = false, ids = [first]) => app.inject({ method: 'POST', url: '/api/production-workspace/batch-assignment', headers: { cookie: 'test_session=test' }, payload: { ids, handlerId: 'follower-test', submit } })
  return { app, request, queries }
}

test('release batch assignment saves the follower without advancing incomplete orders', async (t) => {
  const f = await fixture({ rows: [{ ...row(), order_type: null as never, payload: { workflowChoicesDeferred: true } }] })
  t.after(() => f.app.close())
  const result = await f.request(false, [first, first])
  assert.equal(result.statusCode, 200, result.body)
  const saves = f.queries.filter(({ sql }) => sql.startsWith('UPDATE production_orders'))
  assert.equal(saves.length, 1)
  assert.equal(saves[0]!.params[3], '待指派跟单员')
  assert.equal((saves[0]!.params[2] as Record<string, unknown>).handlerId, 'follower-test')
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
})

test('release batch submit validates every selected order before writing', async (t) => {
  const f = await fixture({ rows: [row(), { ...row(second), order_type: null as never, payload: { workflowChoicesDeferred: true } }] })
  t.after(() => f.app.close())
  const result = await f.request(true, [first, second])
  assert.equal(result.statusCode, 409, result.body)
  assert.match(result.json().details, /订单类型.*下单数量.*是否确认 CAD/)
  assert.ok(result.json().requestId)
  assert.equal(f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
  assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
})

test('release batch submit advances a saved order using its stored CAD choice', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const result = await f.request(true)
  assert.equal(result.statusCode, 200, result.body)
  assert.equal(f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.params[3], '待确认供应商')
})

test('release batch assignment rejects expired sessions, follower roles, other owners and stale stages', async (t) => {
  for (const [options, expected] of [[{ authenticated: false }, 401], [{ role: 'order_follower' }, 403], [{ rows: [{ ...row(), salesperson_union_id: 'other-sales' }] }, 409], [{ rows: [{ ...row(), workflow_status: '待提交CAD' }] }, 409]] as const) {
    const f = await fixture(options as Parameters<typeof fixture>[0])
    t.after(() => f.app.close())
    const result = await f.request()
    assert.equal(result.statusCode, expected, result.body)
    assert.equal(f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
  }
})

test('release batch assignment rolls back invalid followers and database failures', async (t) => {
  for (const [options, expected] of [[{ handler: false }, 400], [{ failSave: true }, 500]] as const) {
    const f = await fixture(options)
    t.after(() => f.app.close())
    const result = await f.request()
    assert.equal(result.statusCode, expected, result.body)
    assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
    assert.equal(f.queries.some(({ sql }) => sql === 'COMMIT'), false)
  }
})
