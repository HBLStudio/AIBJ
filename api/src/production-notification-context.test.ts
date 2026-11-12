import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { loadProductionNotificationContexts } from './production-notification-context.js'

const id = '11111111-1111-4111-8111-111111111111'
test('card product information follows workspace/ownership visibility and never selects follower SKU', async () => {
  const config = loadConfig({ NODE_ENV: 'test' })
  for (const role of ['sales', 'order_follower', 'production_reader', 'super_admin', 'none']) {
    const calls: Array<{ sql: string; params: unknown[] }> = []
    const pool = { query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes('FROM users')) return { rows: [{ id: 'user-1', gray_enabled: true }] }
      if (sql.includes('FROM role_assignments')) return { rows: role === 'none' ? [] : [{ code: role }] }
      assert.match(sql, /po.deleted_at IS NULL/)
      assert.match(sql, /po.create_method <> 'excel'/)
      assert.doesNotMatch(sql, /followerSku|SKU\(跟单|SKU（跟单/)
      if (role === 'sales') assert.match(sql, /po.salesperson_union_id = \$2/)
      if (role === 'order_follower') assert.match(sql, /po.handler_union_id/)
      if (['super_admin', 'production_reader'].includes(role)) assert.equal(params.length, 1)
      return { rows: [{ id, business_sku: '0', order_type: '大货' }] }
    } } as unknown as Pool
    const contexts = await loadProductionNotificationContexts(pool, config, 'recipient', [id, id])
    if (role === 'none') { assert.equal(contexts.size, 0); continue }
    assert.deepEqual(contexts.get(id)?.fields, [{ label: '业务 SKU', value: '0' }, { label: '订单类型', value: '大货' }])
    assert.deepEqual(calls.at(-1)?.params[0], [id])
  }
})

test('unknown, inactive and currently invisible recipients receive no enrichment; errors remain retryable', async () => {
  const config = loadConfig({ NODE_ENV: 'test' })
  const pool = { query: async () => ({ rows: [] }) } as unknown as Pool
  assert.equal((await loadProductionNotificationContexts(pool, config, 'missing', [id])).size, 0)
  const failing = { query: async () => { throw new Error('database unavailable') } } as unknown as Pool
  await assert.rejects(loadProductionNotificationContexts(failing, config, 'recipient', [id]), /database unavailable/)
})
