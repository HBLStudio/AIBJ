import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionRowHeightRoute } from './production-order-row-height.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'

async function fixture(options: { role?: string; authenticated?: boolean; visible?: boolean; failSave?: boolean; initialHeight?: number } = {}) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  let height = options.initialHeight
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'viewer-union', user_id: 'user-1', name: '测试用户', acting_as_role: null, gray_enabled: true }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: options.role ?? 'sales' }] }
    if (sql.startsWith('INSERT INTO system_settings')) {
      if (options.failSave) throw new Error('database unavailable')
      if (options.visible === false) return { rows: [] }
      height = values?.[1] as number
      return { rows: [{ row_height: height }] }
    }
    if (sql.includes('LIMIT') && sql.includes('FROM production_orders po')) return { rows: [{ id, row_height: height, product_images: [], create_method: 'manual', workflow_status: '待指派跟单员', salesperson_union_id: 'viewer-union', created_at: '2026-10-29T00:00:00Z' }] }
    if (sql.includes('COUNT(*)::text AS count')) return { rows: [{ count: '1' }] }
    return { rows: [] }
  }
  const pool = { query } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' })
  const app = Fastify()
  await app.register(cookie)
  await registerProductionRowHeightRoute(app, config, pool)
  await registerProductionListRoutes(app, config, pool)
  const headers = { cookie: 'test_session=test' }
  return { app, queries, save: (body: unknown = { rowHeight: 160 }, orderId = id) => app.inject({ method: 'PATCH', url: '/api/production-workspace/' + orderId + '/row-height', headers, payload: body }), list: () => app.inject({ method: 'GET', url: '/api/production-workspace', headers }) }
}

test('shared row height is returned by the list and repeated saves only write display metadata', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const firstList = await f.list()
  assert.equal(firstList.json().records[0].rowHeight, 80)
  const listSql = f.queries.find(({ sql }) => sql.includes('SELECT po.id, po.feishu_record_id'))
  assert.ok(listSql)
  assert.match(listSql.sql, /LEFT JOIN system_settings production_row_height ON production_row_height\.key = 'production_row_height:' \|\| po\.id::text/)
  assert.doesNotMatch(listSql.sql, /SELECT value->'rowHeight' FROM system_settings/)
  assert.ok(f.queries.filter(({ sql }) => sql.includes('COUNT(*)::text')).every(({ sql }) => !sql.includes('system_settings')))
  for (let i = 0; i < 2; i++) {
    const response = await f.save()
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json(), { rowHeight: 160 })
  }
  const list = await f.list()
  assert.equal(list.statusCode, 200, list.body)
  assert.equal(list.json().records[0].rowHeight, 160)
  const save = f.queries.find(({ sql }) => sql.startsWith('INSERT INTO system_settings'))!
  assert.deepEqual(save.values, [id, 160, 'viewer-union', 'viewer-union'])
  assert.match(save.sql, /po\.deleted_at IS NULL/)
  assert.match(save.sql, /po\.salesperson_union_id = \$4/)
  assert.match(save.sql, /ON CONFLICT \(key\) DO UPDATE/)
  assert.match(save.sql, /production_row_height:/)
  assert.match(save.sql, /updatedByUnionId/)
  assert.ok(!f.queries.some(({ sql }) => /UPDATE production_orders|INSERT INTO (?:audit_logs|outbox|jobs)/.test(sql)))
})

test('all visible production roles share presentation height, including the readonly viewer', async (t) => {
  for (const role of ['super_admin', 'sales', 'order_follower', 'design_dev', 'quoter', 'production_reader']) {
    const f = await fixture({ role })
    t.after(() => f.app.close())
    const response = await f.save({ rowHeight: 56 })
    assert.equal(response.statusCode, 200, role + ': ' + response.body)
    const save = f.queries.find(({ sql }) => sql.startsWith('INSERT INTO system_settings'))!
    if (role === 'order_follower') assert.match(save.sql, /COALESCE\(po.handler_union_id/)
    if (role === 'super_admin' || role === 'production_reader') assert.equal(save.values?.length, 3)
  }
})

test('row heights enforce authentication, workspace access and record visibility', async (t) => {
  for (const [options, status] of [[{ authenticated: false }, 401], [{ role: 'purchaser' }, 403], [{ visible: false }, 404]] as const) {
    const f = await fixture(options)
    t.after(() => f.app.close())
    assert.equal((await f.save()).statusCode, status)
    if (status !== 404) assert.ok(!f.queries.some(({ sql }) => sql.startsWith('INSERT INTO system_settings')))
  }
})

test('row height rejects malformed IDs, non-integers, out-of-range and unrelated updates', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  for (const body of [null, {}, { rowHeight: '160' }, { rowHeight: 55 }, { rowHeight: 601 }, { rowHeight: 80.5 }, { rowHeight: 80, sku: 'changed' }]) {
    assert.equal((await f.save(body)).statusCode, 400, JSON.stringify(body))
  }
  assert.equal((await f.save({ rowHeight: 160 }, 'invalid-order-id')).statusCode, 400)
  assert.ok(!f.queries.some(({ sql }) => sql.startsWith('INSERT INTO system_settings')))
})

test('database failure reports a retryable failure and leaves the old displayed height', async (t) => {
  const f = await fixture({ failSave: true, initialHeight: 120 })
  t.after(() => f.app.close())
  const response = await f.save()
  assert.equal(response.statusCode, 503)
  assert.deepEqual(response.json(), { error: 'production_row_height_save_failed' })
  assert.equal((await f.list()).json().records[0].rowHeight, 120)
})
