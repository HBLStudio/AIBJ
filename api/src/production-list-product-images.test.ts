import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

for (const role of ['sales', 'production_reader']) {
  test(`production list returns every product image in order for ${role}`, async () => {
    const raw = [null, {}, ...Array.from({ length: 4 }, (_, i) => ({ asset_id: `asset-${i}`, name: `产品-${i}.png`, content_type: 'image/png' }))]
    const queries: string[] = []
    const pool = { query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', user_id: 'test-user', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
      if (sql.trimStart().startsWith('SELECT COUNT(*)')) return { rows: [{ count: '1' }] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{ id: 'order-images', product_images: raw, create_method: 'manual', workflow_status: '待指派跟单员', order_type: '样品', salesperson_union_id: 'on_test', list_payload: {} }] }
      return { rows: [] }
    } } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, 200, response.body)
      const record = response.json().records[0]
      assert.deepEqual(record.productImages, Array.from({ length: 4 }, (_, i) => ({ url: `/api/production-workspace/order-images/images/asset-${i}`, name: `产品-${i}.png`, fileToken: `asset-${i}`, contentType: 'image/png' })))
      assert.equal(record.image, record.productImages[0].url)
      const listSql = queries.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))
      assert.match(listSql ?? '', /fields,产品图片/)
    } finally { await app.close() }
  })
}
