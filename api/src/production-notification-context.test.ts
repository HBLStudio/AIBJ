import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { loadProductionNotificationContexts } from './production-notification-context.js'

const id = '11111111-1111-4111-8111-111111111111'
const earlyNotice = { id: 'early-notice', entity_id: id, notification_type: 'production.confirm_cad', title: '待确认供应商' }

test('early cards follow workspace/ownership visibility and never select follower SKU', async () => {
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
    const contexts = await loadProductionNotificationContexts(pool, config, 'recipient', [earlyNotice, { ...earlyNotice, id: 'another-notice' }])
    if (role === 'none') { assert.equal(contexts.size, 0); continue }
    assert.deepEqual(contexts.get(earlyNotice.id)?.fields, [{ label: '业务 SKU', value: '0' }, { label: '订单类型', value: '大货' }])
    assert.deepEqual(calls.at(-1)?.params[0], [id])
  }
})

test('the same order keeps business SKU on early notices and shows confirmed SKU only on the review notice', async () => {
  const config = loadConfig({ NODE_ENV: 'test' })
  const review = { ...earlyNotice, id: 'review', notification_type: 'production.submit_sample_photos', title: '样品待业务确认' }
  const directInbound = { ...review, id: 'inbound', title: '样品已直接入库完成' }
  for (const [finalSku, expected] of [
    [' FINAL-001 ', { label: '最终 SKU', value: 'FINAL-001' }],
    ['0', { label: '最终 SKU', value: '0' }],
    ['', { label: '最终 SKU', value: '未填写' }],
    [null, { label: '业务 SKU', value: 'DRAFT-001' }],
  ] as const) {
    const pool = { query: async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      assert.match(sql, /po.salesperson_union_id = \$2/)
      assert.match(sql, /po.id = ANY\(\$3::uuid\[\]\) AND current_pq.contract_status IN \('已下发', '已变更'\)/)
      assert.deepEqual(params, [[id], 'recipient', [id]])
      return { rows: [{ id, business_sku: 'DRAFT-001', final_sku: finalSku, order_type: '样品' }] }
    } } as unknown as Pool
    const session = { userId: 'recipient-user', unionId: 'recipient' }
    const contexts = await loadProductionNotificationContexts(pool, config, 'recipient', [earlyNotice, review, directInbound], session)
    assert.deepEqual(contexts.get(review.id)?.fields[0], expected)
    for (const notice of [earlyNotice, directInbound]) {
      assert.deepEqual(contexts.get(notice.id)?.fields[0], { label: '业务 SKU', value: 'DRAFT-001' })
    }
  }
})

test('unknown, inactive and currently invisible recipients receive no enrichment; errors remain retryable', async () => {
  const config = loadConfig({ NODE_ENV: 'test' })
  const pool = { query: async () => ({ rows: [] }) } as unknown as Pool
  assert.equal((await loadProductionNotificationContexts(pool, config, 'missing', [earlyNotice])).size, 0)
  const failing = { query: async () => { throw new Error('database unavailable') } } as unknown as Pool
  await assert.rejects(loadProductionNotificationContexts(failing, config, 'recipient', [earlyNotice]), /database unavailable/)
})
