import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

test('production person options require the assigned role and include only the current super admin as exception', async (t) => {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params })
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'admin-union', user_id: 'admin-user', name: '管理员', acting_as_role: null }] }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT DISTINCT u.feishu_union_id AS union_id, u.name')) {
        if (sql.includes("r.code = 'order_follower'")) return { rows: [{ union_id: 'admin-union', name: '管理员', avatar_url: null }, { union_id: 'follower-union', name: '跟单员', avatar_url: null }] }
        if (sql.includes("r.code = 'quoter'")) return { rows: [{ union_id: 'admin-union', name: '管理员', avatar_url: null }, { union_id: 'quoter-union', name: '报价员', avatar_url: null }] }
      }
      return { rows: [] }
    },
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  t.after(() => app.close())

  for (const [path, role, expected] of [
    ['/api/production-orders/handlers', 'order_follower', ['admin-union', 'follower-union']],
    ['/api/production-workspace/quoters', 'quoter', ['admin-union', 'quoter-union']],
  ] as const) {
    queries.length = 0
    const response = await app.inject({ method: 'GET', url: path, headers: { cookie: 'test_session=session-test' } })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().users.map((user: { unionId: string }) => user.unionId), expected)
    const optionsQuery = queries.find((query) => query.sql.includes("r.code = '" + role + "'"))!
    assert.ok(optionsQuery.sql.includes("r.code = 'super_admin'"))
    assert.ok(optionsQuery.sql.includes('u.feishu_union_id = $1'))
    assert.deepEqual(optionsQuery.params, ['admin-union'])
    if (role === 'order_follower') assert.match(optionsQuery.sql, /design_dev/)
    else assert.doesNotMatch(optionsQuery.sql, /design_dev/)
  }
})
