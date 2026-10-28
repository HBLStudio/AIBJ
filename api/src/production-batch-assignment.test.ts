import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionBatchAssignmentRoute } from './production-batch-assignment.js'
import { registerProductionAssignmentDraftRoute } from './production-assignment-draft.js'

const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' })
const ids = ['8dbd52ce-798c-4a92-9cf8-44a57bdf11e1', '8dbd52ce-798c-4a92-9cf8-44a57bdf11e2']
const row = (id = ids[0]!) => ({ id, business_id: id === ids[0] ? 'SC202610270001' : 'SC202610270002', feishu_record_id: null, salesperson_union_id: 'sales-union', workflow_status: '待指派跟单员', order_type: '大货', payload: { orderQuantity: 30, needsCadConfirmation: false, needsMold: false }, void_status: null, shipped: null, remake_result: null })

async function fixture(t: test.TestContext, options: { rows?: unknown[]; role?: string; authenticated?: boolean; validHandler?: boolean; failUpdate?: boolean; denied?: boolean } = {}) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  let released = false
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'sales-union', user_id: 'user-1', name: '测试业务员', acting_as_role: null }] }
    if (sql.includes('SELECT u.name FROM users')) return { rows: options.validHandler === false ? [] : [{ name: '跟单员' }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: options.denied ? [] : [{ code: options.role ?? 'sales' }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: options.rows ?? [row(), row(ids[1])] }
    if (sql.startsWith('UPDATE production_orders') && options.failUpdate && queries.filter((q) => q.sql.startsWith('UPDATE production_orders')).length === 2) throw new Error('write failed')
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => { released = true } }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerProductionBatchAssignmentRoute(app, config, pool)
  await registerProductionAssignmentDraftRoute(app, config, pool)
  t.after(() => app.close())
  return { queries, released: () => released, batch: (payload: unknown = { ids, handlerId: 'follower-union', submit: true }) => app.inject({ method: 'POST', url: '/api/production-workspace/batch-assignment', headers: { cookie: 'test_session=test-only' }, payload }), draft: (payload: unknown = { orderType: '大货', orderQuantity: 0, urgency: '紧急', needsCadConfirmation: false, needsMold: true }) => app.inject({ method: 'PATCH', url: `/api/production-workspace/${ids[0]}/assignment-draft`, headers: { cookie: 'test_session=test-only' }, payload }) }
}

test('inline assignment patches only the requested cell under the existing transaction and audit', async (t) => {
  const original = { ...row(), payload: { orderType: ['大货'], orderQuantity: 30, urgency: '正常交期', needsCadConfirmation: false, remark: '保留' } }
  const f = await fixture(t, { rows: [original] })
  const response = await f.draft({ inline: true, urgency: '紧急' })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find((query) => query.sql.startsWith('UPDATE production_orders'))!
  assert.equal(update.values?.[1], '大货')
  assert.deepEqual(update.values?.[2], { ...original.payload, urgency: '紧急' })
  assert.ok(!update.sql.includes('workflow_status ='))
  assert.ok(f.queries.some((query) => query.sql.includes('production_order.save_assignment_draft')))
  assert.ok(f.queries.some((query) => query.sql === 'COMMIT'))
})

test('inline saves reject stale stages, other owners, missing sessions and malformed patches', async (t) => {
  for (const [options, expected] of [[{ rows: [{ ...row(), workflow_status: '待提交CAD' }] }, 409], [{ rows: [{ ...row(), salesperson_union_id: 'other' }] }, 404], [{ authenticated: false }, 401], [{ role: 'order_follower' }, 403]] as const) {
    const f = await fixture(t, options)
    const response = await f.draft({ inline: true, needsCadConfirmation: false })
    assert.equal(response.statusCode, expected, response.body)
    assert.ok(!f.queries.some((query) => query.sql.startsWith('UPDATE production_orders')))
  }
  const f = await fixture(t)
  for (const payload of [{ inline: true }, { inline: true, orderQuantity: '' }, { inline: true, workflow_status: '已完成' }]) assert.equal((await f.draft(payload)).statusCode, 400)
})

test('batch save accepts incomplete records, keeps assignment stage, and records draft audit', async (t) => {
  const f = await fixture(t, { rows: [{ ...row(), order_type: null, payload: { workflowChoicesDeferred: true } }] })
  const res = await f.batch({ ids: [ids[0], ids[0]], handlerId: 'follower-union', submit: false })
  assert.equal(res.statusCode, 200, res.body)
  const updates = f.queries.filter((q) => q.sql.startsWith('UPDATE production_orders'))
  assert.equal(updates.length, 1)
  assert.equal(updates[0]!.values![3], '待指派跟单员')
  assert.ok(f.queries.some((q) => q.values?.includes('production_order.save_handler')))
  assert.equal(f.queries.filter((q) => q.sql === 'COMMIT').length, 1)
  assert.ok(f.released())
})

test('batch submit keeps each saved quantity and CAD route and locks in consistent order', async (t) => {
  const f = await fixture(t, { rows: [row(), { ...row(ids[1]), payload: { orderQuantity: 7, needsCadConfirmation: true, needsMold: false } }] })
  const res = await f.batch({ ids: [...ids].reverse(), handlerId: 'follower-union', submit: true })
  assert.equal(res.statusCode, 200, res.body)
  const updates = f.queries.filter((q) => q.sql.startsWith('UPDATE production_orders'))
  assert.deepEqual(updates.map((q) => (q.values![2] as { orderQuantity: number }).orderQuantity), [30, 7])
  assert.deepEqual(updates.map((q) => q.values![3]), ['待确认供应商', '待提交CAD'])
  const locked = f.queries.find((q) => q.sql.includes('FOR UPDATE OF po'))!
  assert.match(locked.sql, /ORDER BY po.id FOR UPDATE/)
  assert.match(locked.sql, /productionFlow' IS DISTINCT FROM 'feishu'/)
  assert.deepEqual(locked.values![0], ids)
})

test('one missing record or field rejects the whole batch before any writes and reports business IDs', async (t) => {
  for (const rows of [[row()], [row(), { ...row(ids[1]), order_type: null, payload: { workflowChoicesDeferred: true } }]]) {
    const f = await fixture(t, { rows })
    const res = await f.batch()
    assert.equal(res.statusCode, 409, res.body)
    assert.match(res.json().details, /记录不存在|SC202610270002：缺少订单类型、下单数量、是否确认 CAD/)
    assert.ok(!f.queries.some((q) => q.sql.startsWith('UPDATE')))
    assert.ok(f.queries.some((q) => q.sql === 'ROLLBACK'))
    assert.ok(!f.queries.some((q) => q.sql === 'COMMIT'))
  }
})

test('ownership, inactive handler, stale stage, and write failure never commit', async (t) => {
  for (const options of [{ rows: [{ ...row(), salesperson_union_id: 'other' }, row(ids[1])] }, { validHandler: false }, { rows: [{ ...row(), workflow_status: '待提交CAD' }, row(ids[1])] }, { failUpdate: true }]) {
    const f = await fixture(t, options)
    const res = await f.batch()
    assert.ok(res.statusCode >= 400, res.body)
    assert.ok(!f.queries.some((q) => q.sql === 'COMMIT'))
    assert.ok(f.queries.some((q) => q.sql === 'ROLLBACK'))
    assert.ok(f.released())
  }
})

test('login, role, policy, and batch size are enforced before acquiring record locks', async (t) => {
  for (const [options, status] of [[{ authenticated: false }, 401], [{ role: 'order_follower' }, 403], [{ denied: true }, 403]] as const) {
    const f = await fixture(t, options)
    assert.equal((await f.batch()).statusCode, status)
    assert.ok(!f.queries.some((q) => q.sql.includes('FOR UPDATE')))
  }
  const f = await fixture(t)
  for (const payload of [{ ids: [], handlerId: 'follower', submit: true }, { ids: Array(101).fill(ids[0]), handlerId: 'follower', submit: true }, { ids, handlerId: ' ', submit: false }, { ids: ['invalid'], handlerId: 'follower', submit: true }]) assert.equal((await f.batch(payload)).statusCode, 400)
})

test('individual choices can be saved with no handler or stage advance before returning to batch submit', async (t) => {
  const f = await fixture(t, { rows: [{ ...row(), payload: { workflowChoicesDeferred: true } }] })
  const res = await f.draft()
  assert.equal(res.statusCode, 200, res.body)
  const update = f.queries.find((q) => q.sql.startsWith('UPDATE production_orders'))!
  assert.ok(!update.sql.includes('workflow_status'))
  assert.ok(!update.sql.includes('handler_union_id'))
  assert.deepEqual(update.values![2], { orderType: ['大货'], orderQuantity: 0, urgency: '紧急', needsCadConfirmation: false, needsMold: true })
})

test('ordinary assignment drafts can change workflow options again after saving and still batch submit the chosen route', async (t) => {
  const record = row()
  const f = await fixture(t, { rows: [record] })
  assert.equal((await f.draft({ orderType: '大货', orderQuantity: 30, urgency: '正常交期', needsCadConfirmation: true, needsMold: true })).statusCode, 200)
  const first = f.queries.filter((q) => q.sql.startsWith('UPDATE production_orders')).at(-1)!.values![2] as typeof record.payload
  assert.equal(first.needsCadConfirmation, true)
  assert.equal(first.needsMold, true)
  record.payload = first
  assert.equal((await f.draft({ orderType: '大货', orderQuantity: 30, urgency: '正常交期', needsCadConfirmation: false, needsMold: false })).statusCode, 200)
  const second = f.queries.filter((q) => q.sql.startsWith('UPDATE production_orders')).at(-1)!.values![2] as typeof record.payload
  assert.equal(second.needsCadConfirmation, false)
  assert.equal(second.needsMold, false)
  record.payload = second
  assert.equal((await f.batch({ ids: [record.id], handlerId: 'follower-union', submit: true })).statusCode, 200)
  assert.equal(f.queries.filter((q) => q.sql.startsWith('UPDATE production_orders')).at(-1)!.values![3], '待确认供应商')
})

test('individual draft rejects missing deferred choices and changed stage without writes', async (t) => {
  for (const rows of [[{ ...row(), payload: { workflowChoicesDeferred: true } }], [{ ...row(), workflow_status: '待提交CAD' }]]) {
    const f = await fixture(t, { rows })
    assert.ok((await f.draft({ orderType: '大货', orderQuantity: 1, urgency: '正常交期' })).statusCode >= 400)
    assert.ok(!f.queries.some((q) => q.sql.startsWith('UPDATE')))
  }
})

test('a repeated submit cannot advance or write an already submitted record again', async (t) => {
  const rows = [row()]
  const f = await fixture(t, { rows })
  const input = { ids: [ids[0]], handlerId: 'follower-union', submit: true }
  assert.equal((await f.batch(input)).statusCode, 200)
  rows[0]!.workflow_status = '待确认供应商'
  assert.equal((await f.batch(input)).statusCode, 409)
  assert.equal(f.queries.filter((q) => q.sql.startsWith('UPDATE production_orders')).length, 1)
})
