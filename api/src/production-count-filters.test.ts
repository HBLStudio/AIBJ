import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'

test('production summaries join filtered relations and bind candidate filters once', async () => {
  const captured: string[] = []
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    captured.push(sql)
    const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
    assert.equal(values.length, indexes.length ? Math.max(...indexes) : 0, 'unexpected extra SQL parameters')
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-admin', user_id: 'admin-id', name: '管理员' }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
    return { rows: [] }
  } } as never
  const app = Fastify()
  await app.register(cookie)
  await registerProductionListRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    for (const field of ['orderStatus', 'quoter', 'orderType']) {
      captured.length = 0
      const filters = encodeURIComponent(JSON.stringify([{ field, values: ['测试'] }]))
      const response = await app.inject({ url: `/api/production-workspace?category=manual&columnFilters=${filters}`, headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, 200, response.body)
      const summaries = captured.filter((sql) => sql.includes("SELECT 'todo' AS view") || sql.includes("SELECT 'category:bulk' AS view") || sql.includes('AS all_count'))
      assert.equal(summaries.length, 3)
      for (const sql of summaries) {
        if (field === 'orderStatus' || field === 'quoter') assert.match(sql, /current_pq ON true/)
        if (field === 'quoter') assert.match(sql, /LEFT JOIN users quoter/)
      }
      for (const sql of captured.filter((item) => item.startsWith('SELECT DISTINCT') && item.includes('FROM production_orders po'))) {
        assert.match(sql, /po\.create_method = 'manual'/)
      }
    }
  } finally { await app.close() }
})
