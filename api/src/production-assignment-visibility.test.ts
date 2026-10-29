import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { registerProductionOrderCommentRoutes } from './production-order-comments.js'
import { loadProductionInventoryExportRows } from './production-inventory-export.js'

const orderId = 'f2e0dc72-c3ec-45c8-bc80-3cf5fb7df632'
const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })

async function fixture(roles: string[], status?: string) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const actor = roles.includes('order_follower') ? 'on-follow' : 'on-sales'
  const query = async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: actor, user_id: 'test-user', name: '测试用户', gray_enabled: false }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: roles.map((code) => ({ code })) }
    if (sql.includes('FROM production_orders po') && status) return { rows: [{ id: orderId, feishu_record_id: null, salesperson_union_id: 'on-sales', handler_union_id: 'on-follow', workflow_status: status }] }
    if (sql.includes('FROM production_order_comments c')) return { rows: [{ id: 'comment-1', author_union_id: actor, author_name: '测试用户', body: '业务备注', comment_type: 'general', created_at: new Date(), attachments: [], mentions: [] }] }
    if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 'notification-1' }] }
    if (sql.includes('SELECT COUNT(*)::text AS count')) return { rows: [{ count: '0' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionWorkspaceRoutes(app, config, pool)
  await registerProductionOrderCommentRoutes(app, config, pool)
  return { app, pool, queries }
}

for (const roles of [['order_follower'], ['sales', 'order_follower']]) {
  test('all production read paths use submitted-assignment scope for ' + roles.join('+'), async (t) => {
    const f = await fixture(roles)
    t.after(() => f.app.close())
    for (const [url, expected] of [
      ['/api/production-workspace', 200],
      ['/api/production-workspace?idsOnly=true', 200],
      ['/api/production-media-tasks', 200],
      ['/api/production-workspace/' + orderId, 404],
      ['/api/production-workspace/' + orderId + '/images/asset-1', 404],
      ['/api/production-workspace/' + orderId + '/comments', 404],
      ['/api/production-workspace/' + orderId + '/comments/mention-candidates', 404],
      ['/api/production-workspace/' + orderId + '/comments/assets/asset-1', 404],
    ] as const) {
      f.queries.length = 0
      const response = await f.app.inject({ method: 'GET', url, headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, expected, url + ': ' + response.body)
      const reads = f.queries.filter(({ sql }) => sql.includes('FROM production_orders po'))
      assert.ok(reads.length > 0, url)
      for (const { sql, params } of reads) {
        assert.match(sql, /COALESCE\(BTRIM\(po.workflow_status\), ''\) <> '待指派跟单员'/, url)
        assert.ok(params.includes('on-follow'), url)
      }
    }
    f.queries.length = 0
    await assert.rejects(loadProductionInventoryExportRows(f.pool, config, { recordIds: [orderId], roles, unionId: 'on-follow' }), { status: 403 })
    const exportRead = f.queries.find(({ sql }) => sql.includes('FROM production_orders po'))
    if (roles.includes('sales')) assert.equal(exportRead, undefined)
    else {
      assert.ok(exportRead)
      assert.match(exportRead.sql, /<> '待指派跟单员'/)
    }
  })
}

for (const status of ['待指派跟单员', '待提交CAD', '待确认供应商']) {
  test('production comments notify the follower only after submission: ' + status, async (t) => {
    const f = await fixture(['sales'], status)
    t.after(() => f.app.close())
    const boundary = 'comment-assignment-visibility'
    const response = await f.app.inject({
      method: 'POST', url: '/api/production-workspace/' + orderId + '/comments',
      headers: { cookie: 'test_session=test', 'content-type': 'multipart/form-data; boundary=' + boundary },
      payload: '--' + boundary + '\r\nContent-Disposition: form-data; name="body"\r\n\r\n业务备注\r\n--' + boundary + '--\r\n',
    })
    assert.equal(response.statusCode, 200, response.body)
    const recipients = f.queries.filter(({ sql }) => sql.includes('INSERT INTO notifications')).map(({ params }) => params[0])
    assert.deepEqual(recipients, status === '待指派跟单员' ? [] : ['on-follow'])
  })
}
