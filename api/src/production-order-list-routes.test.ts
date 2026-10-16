import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

function assertSqlBindCount(sql: string, params: unknown[] = []) {
  const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
  const required = indexes.length ? Math.max(...indexes) : 0
  assert.equal(params.length, required, `SQL bind count mismatch for: ${sql}`)
}

test('production list total applies column filters while summary keeps overall counts', async () => {
  const captured: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params })
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id', acting_as_role: null }] }
      }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [] }
      if (sql.includes("SELECT 'all' AS view")) {
        return {
          rows: [
            { view: 'all', count: '105' },
            { view: 'cad_submit', count: '69' },
            { view: 'cad', count: '1' },
            { view: 'supplier', count: '0' },
            { view: 'sample', count: '0' },
            { view: 'follow', count: '8' },
            { view: 'done', count: '27' },
            { view: 'void', count: '0' },
          ],
        }
      }
      if (sql.includes('SELECT COUNT(*)::text AS count')) return { rows: [{ count: '1' }] }
      if (sql.includes('LIMIT') && sql.includes('FROM production_orders po')) {
        return {
          rows: [{
            id: 'production-1',
            feishu_record_id: 'rec-production-1',
            sku: 'TEST-PROD-02',
            payload_sku: null,
            quote_sku: null,
            requirements: '测试生产要求',
            quote_description: null,
            product_images: [],
            payload_order_type: ['样品'],
            create_method: 'manual',
            order_type: '样品',
            cad_result: null,
            sample_result: null,
            shipped: null,
            void_status: null,
            remake_result: null,
            workflow_status: '待提交CAD',
            handler_union_id: null,
            handler_name: null,
            salesperson_union_id: null,
            salesperson_name: null,
            created_at: '2026-10-13T09:46:55.000Z',
            contract_status: null,
          }],
        }
      }
      return { rows: [] }
    },
  } as never

  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    pool,
  )
  const filters = encodeURIComponent(JSON.stringify([{ field: 'orderType', values: ['样品'] }]))
  const response = await app.inject({
    method: 'GET',
    url: `/api/production-workspace?view=all&page=2&pageSize=10&columnFilters=${filters}`,
    headers: { cookie: 'test_session=session-test' },
  })
  await app.close()

  assert.equal(response.statusCode, 200)
  const body = response.json() as { total: number; summary: { all: number }; records: unknown[] }
  assert.equal(body.total, 1)
  assert.equal(body.summary.all, 105)
  assert.equal(body.records.length, 1)

  const filteredTotal = captured.find((item) => item.sql.includes('SELECT COUNT(*)::text AS count'))
  assert.ok(filteredTotal)
  assert.match(filteredTotal.sql, /productionListOrderTypeSql|po\.order_type|po\.payload->'orderType'/)
})
