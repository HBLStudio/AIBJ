import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionHistoryRoute } from './production-order-history-routes.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
async function fixture(options: { authenticated?: boolean; role?: string; hidden?: boolean; failed?: boolean; exported?: boolean; count?: number; attachments?: boolean } = {}) {
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const query = async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values })
    const binds = [...sql.matchAll(new RegExp('[$]([0-9]+)', 'g'))].map((match) => Number(match[1]))
    assert.equal(values.length, binds.length ? Math.max(...binds) : 0)
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'sales-union', user_id: 'user-1', name: '业务员', acting_as_role: null }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: options.role ?? 'sales' }] }
    if (sql.includes('FROM production_orders po')) return { rows: options.hidden ? [] : [{ id, current_quote_id: null, contract_exported_at: options.exported ? '2026-10-28T00:00:00Z' : null }] }
    if (sql.includes('FROM audit_logs a')) {
      if (options.failed) throw new Error('database connection failed INTERNAL SECRET')
      if (options.attachments) return { rows: [{ id: 'dfbd52ce-798c-4a92-9cf8-44a57bdf11e2', action: 'production_order.fields.save', actor_name: '业务员', created_at: '2026-11-02T00:00:00Z', before_value: { cadImages: [] }, after_value: { cadImages: [{ asset_id: 'local-secret', name: '确认图.png', content_type: 'image/png' }] } }] }
      return { rows: Array.from({ length: options.count ?? 1 }, (_, index) => ({ id: 'event-' + index, action: 'production_order.fields.save', actor_name: '测试业务员', created_at: '2026-10-29T10:00:00Z', before_value: { sku: 'OLD', supplier: 'SECRET-OLD', followerSku: 'HIDDEN-OLD' }, after_value: { sku: 'NEW', supplier: 'SECRET-NEW', followerSku: 'HIDDEN-NEW' } })) }
    }
    return { rows: [] }
  }
  const app = Fastify()
  await app.register(cookie)
  await registerProductionHistoryRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), { query } as unknown as Pool)
  return { app, queries, request: (suffix = '') => app.inject({ method: 'GET', url: '/api/production-workspace/' + id + '/history' + suffix, headers: { cookie: 'test_session=test' } }) }
}

test('history enforces the same row visibility as production detail and redacts both snapshots', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const response = await f.request()
  assert.equal(response.statusCode, 200, response.body)
  const body = response.json()
  assert.equal(body.entries[0].actorName, '测试业务员')
  assert.deepEqual(body.entries[0].changes, [{ label: '业务 SKU', before: 'OLD', after: 'NEW' }])
  assert.ok(!response.body.includes('SECRET'))
  assert.ok(!response.body.includes('HIDDEN'))
  const visibility = f.queries.find(({ sql }) => sql.includes('FROM production_orders po'))!
  assert.ok(visibility.sql.includes('po.deleted_at IS NULL'))
  assert.ok(visibility.sql.includes('po.salesperson_union_id = $2'))
  assert.ok(visibility.sql.includes("origin"))
  assert.deepEqual(visibility.values, [id, 'sales-union'])
  assert.ok(!f.queries.some(({ sql }) => /^(INSERT|UPDATE|DELETE)/.test(sql)))
})

test('history allows reader roles and follower visibility without adding write permission', async (t) => {
  for (const role of ['production_reader', 'order_follower', 'super_admin']) {
    const f = await fixture({ role })
    t.after(() => f.app.close())
    const response = await f.request()
    assert.equal(response.statusCode, 200, role + ': ' + response.body)
    assert.ok(response.json().entries[0].changes.some((change: { label: string }) => change.label === '供应商'))
    const visibility = f.queries.find(({ sql }) => sql.includes('FROM production_orders po'))!
    if (role === 'order_follower') {
      assert.ok(visibility.sql.includes('po.handler_union_id'))
      assert.ok(visibility.sql.includes("<> '待指派跟单员'"))
    } else assert.deepEqual(visibility.values, [id])
  }
})

test('history rejects unauthenticated unauthorized hidden and invalid requests without reading audits', async (t) => {
  for (const [options, suffix, expected] of [[{ authenticated: false }, '', 401], [{ role: 'purchaser' }, '', 403], [{ hidden: true }, '', 404], [{}, '?page=0', 400], [{}, '?page=abc', 400]] as const) {
    const f = await fixture(options)
    t.after(() => f.app.close())
    assert.equal((await f.request(suffix)).statusCode, expected)
    assert.ok(!f.queries.some(({ sql }) => sql.includes('FROM audit_logs a LEFT JOIN users')))
  }
})

test('history page is bounded and linked approvals use only the authoritative quote', async (t) => {
  const f = await fixture({ count: 51 })
  t.after(() => f.app.close())
  const response = await f.request('?page=2')
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().entries.length, 50)
  assert.equal(response.json().hasMore, true)
  assert.equal(response.json().page, 2)
  const audit = f.queries.find(({ sql }) => sql.includes('FROM audit_logs a LEFT JOIN users'))!
  assert.deepEqual(audit.values, [id, null, 51, 50])
  assert.ok(audit.sql.includes('a.created_at DESC, a.id DESC'))
  assert.ok(audit.sql.includes('l.production_quote_id = $2'))
  assert.ok(audit.sql.includes('c.production_quote_id = $2'))
  assert.ok(audit.sql.includes('labor.withdraw_approval'))
  assert.ok(audit.sql.includes('labor.return_to_follower'))
  assert.ok(audit.sql.includes("a.action = 'contract.export'"))
  assert.ok(!audit.sql.includes('before_value->'))
})

test('historical follower SKU becomes visible only after the existing contract export gate', async (t) => {
  const f = await fixture({ exported: true })
  t.after(() => f.app.close())
  const response = await f.request()
  assert.ok(response.json().entries[0].changes.some((change: { label: string }) => change.label === '跟单 SKU'))
  assert.ok(!response.body.includes('SECRET'))
})

test('history database failure returns a traceable retryable error without exception contents', async (t) => {
  const f = await fixture({ failed: true })
  t.after(() => f.app.close())
  const response = await f.request()
  assert.equal(response.statusCode, 500)
  assert.equal(response.json().error, 'production_history_unavailable')
  assert.ok(response.json().requestId)
  assert.ok(!response.body.includes('INTERNAL SECRET'))
})

test('history API adds snapshot-scoped media links without raw file identifiers', async (t) => {
  const f = await fixture({ attachments: true })
  t.after(() => f.app.close())
  const response = await f.request()
  assert.equal(response.statusCode, 200, response.body)
  const change = response.json().entries[0].changes[0]
  assert.deepEqual(change.beforeAttachments, [])
  assert.deepEqual(change.afterAttachments, [{ name: '确认图.png', contentType: 'image/png', url: '/api/production-workspace/' + id + '/history/dfbd52ce-798c-4a92-9cf8-44a57bdf11e2/attachments/cadImages/after/0' }])
  assert.ok(!response.body.includes('local-secret'))
  const media = await f.app.inject({ method: 'GET', url: change.afterAttachments[0].url, headers: { cookie: 'test_session=test' } })
  assert.equal(media.statusCode, 404)
  assert.ok(f.queries.some(({ sql, values }) => sql.includes("entity_type = 'production_order' AND entity_id = $2") && values[0] === 'dfbd52ce-798c-4a92-9cf8-44a57bdf11e2' && values[1] === id))
})
