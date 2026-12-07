import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'

async function fixture(
  t: test.TestContext,
  createMethod: 'manual' | 'quote_system',
  status = '待提交CAD',
  role = 'order_follower',
  handler = 'follower-union',
  orderType = '大货',
  payloadOverrides: Record<string, unknown> = {},
  salesperson = 'sales-union',
) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const row = {
    id, feishu_record_id: createMethod === 'quote_system' ? 'remote-record' : null, create_method: createMethod,
    cad_result: null, void_status: null, remake_result: null, handler_union_id: handler,
    salesperson_union_id: salesperson, workflow_status: status, order_type: orderType, sku: 'BUSINESS-SKU', created_at: '2026-10-30T00:00:00Z',
    payload: { origin: 'test', needsCadConfirmation: true, followerSku: 'FOLLOWER-SKU', followerRequirements: '原要求', remark: '保留业务备注', ...payloadOverrides },
  }
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'follower-union', user_id: 'user-1', name: '测试跟单员', acting_as_role: null, gray_enabled: true }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: values?.[2] === 'production.order.edit_sales' ? [] : [{ code: role }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [row] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionOrderSaveRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), pool)
  t.after(() => app.close())
  return {
    queries,
    row,
    save: (body: unknown = { followerRequirements: '修改后的跟单要求' }) => app.inject({
      method: 'PATCH', url: '/api/production-workspace/' + id, headers: { cookie: 'test_session=test' }, payload: body,
    }),
  }
}

for (const handler of ['follower-union', 'other-follower']) {
  test('design follower PATCH respects actual assignment: ' + handler, async (t) => {
    const f = await fixture(t, 'manual', '待提交CAD', 'design_dev', handler)
    const response = await f.save()
    assert.equal(response.statusCode, handler === 'follower-union' ? 200 : 404, response.body)
    assert.equal(f.queries.some(({ sql }) => sql === 'COMMIT'), handler === 'follower-union')
  })
}

test('assigned follower saves requirements through PATCH while CAD is awaiting upload for both creation methods', async (t) => {
  for (const createMethod of ['manual', 'quote_system'] as const) {
    const f = await fixture(t, createMethod)
    const response = await f.save()
    assert.equal(response.statusCode, 200, response.body)
    const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
    const payload = update.values?.[1] as Record<string, unknown>
    assert.equal(payload.followerRequirements, '修改后的跟单要求')
    assert.equal(payload.followerSku, f.row.payload.followerSku)
    assert.equal(payload.remark, f.row.payload.remark)
    assert.ok(!update.sql.includes('workflow_status'))
    assert.ok(f.queries.some(({ sql }) => sql.includes('production_order.fields.save')))
    assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
    const outbox = f.queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))
    if (createMethod === 'quote_system') {
      assert.deepEqual((outbox?.values?.[1] as { fields: unknown }).fields, { '生产要求（跟单填写）': '修改后的跟单要求' })
      assert.ok(f.queries.some(({ sql }) => sql.includes('INSERT INTO jobs')))
    } else assert.equal(outbox, undefined)
  }
})

test('follower requirements stay editable while a record is in labor confirmation', async (t) => {
  const f = await fixture(t, 'manual', '工费确认中')
  const response = await f.save()
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.equal((update.values?.[1] as Record<string, unknown>).followerRequirements, '修改后的跟单要求')
  assert.ok(!update.sql.includes('workflow_status'))
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
})

test('串珠款 follower SKU save completes the order and skips every later workflow node', async (t) => {
  const f = await fixture(t, 'manual', '待跟单填写SKU', 'order_follower', 'follower-union', '串珠款', {
    followerSku: '',
    followerRequirements: '',
    needsCadConfirmation: false,
    needsMold: false,
  })
  const response = await f.save({ followerSku: 'BEAD-001' })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  const payload = update.values?.[1] as Record<string, unknown>
  assert.equal(payload.followerSku, 'BEAD-001')
  assert.ok(update.sql.includes('workflow_status'))
  assert.ok(update.values?.includes('已完成'))
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
})

test('a closed 串珠款 order keeps its closed status when its follower SKU is saved', async (t) => {
  const f = await fixture(t, 'manual', '已结单', 'order_follower', 'follower-union', '串珠款', {
    followerSku: '',
    followerRequirements: '',
    needsCadConfirmation: false,
    needsMold: false,
  }, 'follower-union')
  const response = await f.save({ followerSku: 'BEAD-002' })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.equal((update.values?.[1] as Record<string, unknown>).followerSku, 'BEAD-002')
  assert.ok(!update.sql.includes('workflow_status'))
  assert.ok(!update.values?.includes('已完成'))
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
})
