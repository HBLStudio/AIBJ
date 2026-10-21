import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { registerProductionManualCreateRoute } from './production-order-manual.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'

async function fixture(options: { gray?: boolean; policy?: boolean; testOnly?: boolean; notificationFailure?: boolean } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  let released = false
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-manual-test-'))
  const query = async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ user_id: 'sales-id', union_id: 'on-sales', gray_enabled: options.gray ?? true }] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: options.policy === false ? [] : [{ action_key: 'production.order.create' }] }
    if (sql.includes('SELECT DISTINCT r.code')) {
      const code = options.followerOnly ? 'order_follower' : options.policy === false ? 'sales' : 'super_admin'
      return { rows: params[2] === 'production.order.create' && options.policy === false ? [] : [{ code }] }
    }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    if (sql.includes('SELECT handler_union_id')) {
      assert.equal(released, true, 'notification must run after releasing the transaction connection')
      if (options.notificationFailure) throw new Error('notification_unavailable')
    }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => { released = true } }) } as never
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: directory, PRODUCTION_WORKSPACE_TEST_ONLY: String(options.testOnly ?? true) })
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionManualCreateRoute(app, config, pool)
  await registerProductionListRoutes(app, config, pool)
  return { app, queries, directory, cleanup: async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }) } }
}

const headers = { cookie: 'test_session=test' }
const input = { handlerId: 'on-follow', sku: 'MANUAL-1', productionRequirements: '本地生产要求', orderType: '样品', urgency: '正常交期', orderQuantity: '1' }

function formPayload(fields = input) {
  const boundary = 'aibj-manual-boundary'
  return {
    headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(fields)}\r\n--${boundary}\r\nContent-Disposition: form-data; name="productImages"; filename="product.png"\r\nContent-Type: image/png\r\n\r\nimage-bytes\r\n--${boundary}--\r\n`),
  }
}

for (const testOnly of [true, false]) {
  for (const gray of [true, false]) {
    for (const policy of [true, false]) {
      test(`manual create permission matches gray=${gray}, policy=${policy}, testOnly=${testOnly}`, async () => {
        const f = await fixture({ gray, policy, testOnly })
        try {
          const list = await f.app.inject({ method: 'GET', url: '/api/production-workspace', headers })
          assert.equal(list.statusCode, 200)
          assert.equal(list.json().permissions.createManual, gray && policy)
          const create = await f.app.inject({ method: 'POST', url: '/api/production-workspace', headers, payload: input })
          assert.equal(create.statusCode, !gray ? 423 : !policy ? 403 : 400)
          assert.equal(create.json().error, !gray ? 'production_gray_required' : !policy ? 'production_order_manual_sales_only' : 'production_order_product_image_required')
          assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
        } finally { await f.cleanup() }
      })
    }
  }
}

for (const testOnly of [true, false]) {
  test(`manual gray order is local, visible and committed before notifying, testOnly=${testOnly}`, async () => {
    const f = await fixture({ testOnly, notificationFailure: true })
    try {
      const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload() })
      assert.equal(response.statusCode, 201)
      assert.equal(response.json().syncStatus, 'synced')
      const insert = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!
      const payload = insert.params[3] as Record<string, unknown>
      assert.equal(payload.origin, 'test')
      assert.equal(payload.productionFlow, 'local')
      assert.equal(insert.params[4], 'on-sales')
      assert.match(insert.sql, /sync_status/)
      assert.match(insert.sql, /'synced'/)
      assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages') || sql.includes('INSERT INTO jobs')), false)
      assert.equal(f.queries.some(({ sql }) => sql === 'ROLLBACK'), false)
      assert.ok(f.queries.some(({ sql }) => sql.includes('SELECT handler_union_id')))
      assert.equal((await fs.readdir(path.join(f.directory, 'production-order-assets', response.json().orderId))).length, 1)
    } finally { await f.cleanup() }
  })
}

test('manual create rejects expired login and starts unassigned orders at handler assignment', async () => {
  const f = await fixture()
  try {
    const unauthenticated = await f.app.inject({ method: 'POST', url: '/api/production-workspace', payload: input })
    assert.equal(unauthenticated.statusCode, 401)
    const missingFollower = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, handlerId: '' }) })
    assert.equal(missingFollower.statusCode, 201)
    const insert = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))
    assert.equal(insert?.params[2], null)
    assert.equal(insert?.params[7], '待指派跟单员')
  } finally { await f.cleanup() }
})

test('manual create is denied to a follower even when a create policy is present', async () => {
  const f = await fixture({ followerOnly: true })
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', headers, payload: input })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error, 'production_order_manual_sales_only')
  } finally { await f.cleanup() }
})
