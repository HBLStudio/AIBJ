import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'
import { productionMediaTasksSql } from './production-media-tasks.js'

const actions = new Set(['production.submit_sample_photos', 'production.submit_mold_photos'])
const predicate = (roles: string[], kind: 'all' | 'product' | 'mold' = 'all', actionKeys = actions) => productionMediaTasksSql({ roles: new Set(roles), kind, actionKeys, me: '$1' })

test('media tasks constrain each role to its own action and union id', () => {
  assert.equal(predicate(['design_dev']), predicate(['order_follower']))
  const follower = predicate(['order_follower'])
  assert.match(follower, /handler_union_id.*= \$1/)
  assert.match(follower, /= '待提交样品图'/)
  assert.match(follower, /= '待提交模具影像'/)
  assert.doesNotMatch(follower, /salesperson_union_id = \$1|= '待确认模具影像'/)
  const sales = predicate(['sales'])
  assert.match(sales, /^\(FALSE\)/)
  const combined = predicate(['sales', 'order_follower'])
  assert.match(combined, /handler_union_id.*= \$1/)
  assert.doesNotMatch(combined, /salesperson_union_id = \$1/)
})

test('media tasks respect denied actions, read-only roles, kind and administrator capabilities', () => {
  assert.match(predicate(['production_reader']), /^\(FALSE\)/)
  assert.match(predicate(['super_admin'], 'all', new Set()), /^\(FALSE\)/)
  assert.match(predicate(['order_follower'], 'mold', new Set(['production.submit_sample_photos'])), /^\(FALSE\)/)
  assert.match(predicate(['order_follower'], 'product', new Set(['production.submit_mold_photos'])), /^\(FALSE\)/)
  assert.match(predicate(['order_follower'], 'mold'), /= '待提交模具影像'/)
  assert.doesNotMatch(predicate(['order_follower'], 'mold'), /= '待提交样品图'/)
  const admin = predicate(['super_admin'])
  assert.match(admin, /= '待提交样品图'/)
  assert.match(admin, /= '待提交模具影像'/)
  assert.doesNotMatch(admin, /= \$1/)
  assert.doesNotMatch(predicate(['super_admin'], 'product'), /= '待提交模具影像'/)
})

test('same-person sales media tasks use the counterpart policy only under both current owner fields', () => {
  const sql = productionMediaTasksSql({
    roles: new Set(['sales']), kind: 'all', actionKeys: new Set(['production.order.edit_sales']), me: '$1',
    sameOwnerPolicy: { role: 'order_follower', actionKeys: actions },
  })
  assert.match(sql, /salesperson_union_id = \$1/)
  assert.match(sql, /handler_union_id.*= \$1/s)
  assert.match(sql, /= '待提交样品图'/)
  assert.match(sql, /= '待提交模具影像'/)
})

test('issued bulk contracts remain actionable until shipped and voided orders stay excluded', () => {
  const sql = predicate(['super_admin'])
  assert.match(sql, /NOT .*void_status/s)
  assert.match(sql, /workflow_status, ''\) <> '已完成'/)
  assert.match(sql, /'大货' AND COALESCE\(po.shipped, ''\) = '已发货' AND COALESCE\(current_pq.contract_status/)
  assert.match(sql, /sample_result, ''\) = '入库发货'/)
})

async function fixture(roles = ['order_follower'], authenticated = true, status = '待提交样品图') {
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    if (sql.includes('FROM auth_sessions')) return { rows: authenticated ? [{ union_id: 'on_mobile', name: '手机用户', user_id: 'mobile-user', acting_as_role: null }] : [] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [...actions].map((action_key) => ({ action_key })) }
    if (sql.includes('FROM role_assignments')) return { rows: roles.map((code) => ({ code })) }
    if (!sql.includes('FROM production_orders po')) return { rows: [] }
    queries.push({ sql, values })
    const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
    assert.equal(values.length, Math.max(...indexes))
    if (sql.startsWith('SELECT COUNT(*)::text AS count')) return { rows: [{ count: sql.includes('(FALSE)') ? '0' : '1' }] }
    return { rows: [{ id: 'po-mobile', business_id: 'SC202610280001', sku: 'FOLLOW-SKU', business_sku: 'BUSINESS-SKU', follower_sku: 'FOLLOW-SKU', mabang_order: 'MB-001', order_type: '大货', status, product_images: [{ asset_id: 'asset-mobile', name: '产品.jpg' }], production_requirements: '银链', follower_requirements: '卷好', created_at: '2026-10-28T02:00:00Z' }] }
  } } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  return { app, queries, headers: { cookie: 'test_session=mobile-test' } }
}

test('media task route searches both SKUs, business id, Mabang and requirements before pagination', async () => {
  const { app, queries, headers } = await fixture()
  try {
    const response = await app.inject({ method: 'GET', url: '/api/production-media-tasks?query=MB-001&page=2&pageSize=20', headers })
    assert.equal(response.statusCode, 200)
    const result = response.json()
    assert.equal(result.total, 1)
    assert.equal(result.records[0].kind, 'product')
    assert.equal(result.records[0].image, '/api/production-workspace/po-mobile/images/asset-mobile')
    assert.equal(result.records[0].supplier, undefined)
    const list = queries.find((query) => query.sql.startsWith('SELECT po.id'))!
    assert.ok(list)
    assert.match(list.sql, /salesperson_union_id|handler_union_id/)
    assert.match(list.sql, /mabangOrder/)
    assert.match(list.sql, /followerSku/)
    assert.match(list.sql, /productionRequirements/)
    assert.match(list.sql, /business_record_ids/)
    assert.doesNotMatch(list.sql, /bri\.business_id LIKE/)
    assert.match(list.sql, /LEFT JOIN business_record_ids production_business/)
    assert.doesNotMatch(list.sql, /SELECT bri\.business_id FROM business_record_ids/)
    const count = queries.find((query) => query.sql.startsWith('SELECT COUNT'))
    assert.ok(count)
    assert.doesNotMatch(count.sql, /business_record_ids/)
    assert.ok(list.values.includes('%mb-001%'))
    assert.deepEqual(list.values.slice(-2), [20, 20])
    assert.ok(queries.find((query) => query.sql.startsWith('SELECT COUNT'))?.sql.includes('ILIKE'))
    queries.length = 0
    const byBusinessId = await app.inject({ method: 'GET', url: '/api/production-media-tasks?query=sc202611020001', headers })
    assert.equal(byBusinessId.statusCode, 200)
    const idList = queries.find((query) => query.sql.startsWith('SELECT po.id'))
    assert.ok(idList)
    assert.match(idList.sql, /bri\.business_id LIKE/)
    assert.ok(idList.values.includes('SC202611020001%'))
  } finally { await app.close() }
})

test('read-only users have no media tasks and invalid filters or expired sessions are rejected', async () => {
  const reader = await fixture(['production_reader'])
  const expired = await fixture(['order_follower'], false)
  try {
    const empty = await reader.app.inject({ method: 'GET', url: '/api/production-media-tasks', headers: reader.headers })
    assert.deepEqual(empty.json().records, [])
    assert.equal(empty.json().total, 0)
    assert.equal((await reader.app.inject({ method: 'GET', url: '/api/production-media-tasks?kind=other', headers: reader.headers })).statusCode, 400)
    assert.equal((await expired.app.inject({ method: 'GET', url: '/api/production-media-tasks', headers: expired.headers })).statusCode, 401)
  } finally { await reader.app.close(); await expired.app.close() }
})

test('sales have no mobile mold submission tasks even with the old action policy', async () => {
  const { app, queries, headers } = await fixture(['sales'])
  try {
    const response = await app.inject({ method: 'GET', url: '/api/production-media-tasks?kind=mold&query=SKU', headers })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().records, [])
    assert.equal(response.json().total, 0)
    assert.equal(queries.some((query) => query.sql.startsWith('SELECT po.id')), false)
    assert.match(queries[0]!.sql, /\(FALSE\)/)
  } finally { await app.close() }
})

test('follower mobile mold tasks use assigned follower ownership before counting and paging', async () => {
  const { app, queries, headers } = await fixture(['order_follower'], true, '待提交模具影像')
  try {
    const response = await app.inject({ method: 'GET', url: '/api/production-media-tasks?kind=mold', headers })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().total, 1)
    assert.equal(response.json().records[0].kind, 'mold')
    for (const query of queries) {
      assert.match(query.sql, /handler_union_id, NULLIF\(po\.payload->>'handlerId', ''\)\) = \$2/)
      assert.match(query.sql, /= '待提交模具影像'/)
      // A same-person check may occur inside status normalization and the
      // unsubmitted-assignment exception; the handler predicate remains required.
      assert.doesNotMatch(query.sql, /= '待确认模具影像'|= '待提交样品图'/)
    }
  } finally { await app.close() }
})
