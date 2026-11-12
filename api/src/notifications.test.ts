import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerNotificationRoutes } from './notifications.js'
import { encodeNotificationCursor } from './notification-list-query.js'

test('notification center shares actionable copy while preserving recipient, ID, time and read state', async (t) => {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const createdAt = '2026-10-26T02:05:09.000Z'
  const pool = { query: async (sql: string, params: unknown[]) => {
    calls.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-recipient', name: '测试用户', user_id: 'user-1', gray_enabled: false }] }
    if (sql.includes('count(*)')) return { rows: [{ count: '2' }] }
    return { rows: [
      { id: 'notification-1', notification_type: 'quote.return', title: '报价已退回', body: '原因：资料不齐', entity_type: 'quote', entity_id: 'quote-1', action_url: 'https://aibj.example/quotes/quote-1', source: 'workflow', read_at: null, created_at: createdAt },
      { id: 'notification-2', notification_type: 'action.failure', title: '保存失败', body: '请重试', entity_type: 'quote', entity_id: 'quote-2', source: 'system_result', read_at: createdAt, created_at: createdAt },
    ] }
  } } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test' })
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerNotificationRoutes(app, config, pool)
  const response = await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: config.AUTH_SESSION_COOKIE + '=test-session' } })
  assert.equal(response.statusCode, 200)
  const result = response.json()
  assert.equal(result.unreadCount, 2)
  assert.match(result.notifications[0].body, /原因：资料不齐\n下一步：.*重新提交审核/)
  assert.equal(result.notifications[0].entityId, 'quote-1')
  assert.equal(result.notifications[0].createdAt, createdAt)
  assert.equal(result.notifications[0].readAt, null)
  assert.equal(result.notifications[1].body, '请重试')
  for (const call of calls.filter((item) => item.sql.includes('FROM notifications'))) {
    assert.match(call.sql, /recipient_union_id = \$1/)
    assert.equal(call.params[0], 'on-recipient')
  }
})

test('unread/search/cursor filter at the database and production links use business ids', async (t) => {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const time = '2026-11-12 01:02:03.123456+00'
  const ids = ['33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222']
  const pool = { query: async (sql: string, params: unknown[]) => {
    calls.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'recipient', user_id: 'user-1', gray_enabled: false }] }
    if (sql.includes('count(*)')) return { rows: [{ count: '41' }] }
    return { rows: ids.map((id, index) => ({ id, notification_type: 'production.submit_cad', title: 'CAD图待确认', body: '请确认',
      entity_id: 'legacy-order', business_id: 'SC202611100015', read_at: null, created_at: time, cursor_created_at: time,
      action_url: '/production-orders/wrong', source: 'workflow', entity_type: 'production_order', index })) }
  } } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test' })
  const app = Fastify(); t.after(() => app.close())
  await app.register(cookie); await registerNotificationRoutes(app, config, pool)
  const headers = { cookie: config.AUTH_SESSION_COOKIE + '=test' }
  const cursor = encodeNotificationCursor(time, ids[0])
  const response = await app.inject({ url: '/api/notifications?' + new URLSearchParams({ unread: 'true', query: 'SC2026_%', cursor, limit: '1' }), headers })
  assert.equal(response.statusCode, 200)
  const result = response.json()
  assert.equal(result.notifications.length, 1)
  assert.equal(result.unreadCount, 41)
  assert.equal(result.nextCursor, cursor)
  assert.equal(result.notifications[0].actionUrl, '/production-orders?query=SC202611100015&status=all&category=&page=1')
  const sql = calls.find(call => call.sql.includes('FROM notifications n'))!
  assert.match(sql.sql, /n\.recipient_union_id = \$1/)
  assert.match(sql.sql, /n\.read_at IS NULL/)
  assert.match(sql.sql, /\(n.created_at, n.id\) < /)
  assert.match(sql.sql, /ORDER BY n.created_at DESC, n.id DESC/)
  assert.deepEqual(sql.params, ['recipient', '%SC2026\\_\\%%', time, ids[0], 2])
  assert.equal((await app.inject({ url: '/api/notifications?cursor=bad', headers })).statusCode, 400)
  assert.equal((await app.inject({ url: '/api/notifications' })).statusCode, 401)
})

test('media submission notifications retain the unfiltered list destination in the inbox', async (t) => {
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'recipient', user_id: 'user-1' }] }
    if (sql.includes('count(*)')) return { rows: [{ count: '2' }] }
    return { rows: ['production.procurement_ordered', 'production.confirm_mold'].map(type => ({ id: type, notification_type: type,
      title: '待提交影像', entity_id: 'legacy-order', business_id: 'SC202611100015', created_at: '2026-11-12T01:00:00Z' })) }
  } } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test' }); const app = Fastify(); t.after(() => app.close())
  await app.register(cookie); await registerNotificationRoutes(app, config, pool)
  const response = await app.inject({ url: '/api/notifications', headers: { cookie: config.AUTH_SESSION_COOKIE + '=test' } })
  assert.deepEqual(response.json().notifications.map((row: { actionUrl: string }) => row.actionUrl), ['/production-orders', '/production-orders'])
})
