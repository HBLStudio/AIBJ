import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerNotificationRoutes } from './notifications.js'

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
