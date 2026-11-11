import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'

async function fixture(t: test.TestContext, status: string, options: { role?: string; owner?: string; policy?: boolean; remote?: boolean; voided?: boolean; returned?: boolean } = {}) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const row = {
    id: 'order', feishu_record_id: options.remote ? 'remote' : null, create_method: options.remote ? 'quote_system' : 'manual',
    cad_result: '已确认', void_status: options.voided ? '作废' : null, remake_result: options.returned ? '确认退货' : null,
    handler_union_id: 'follower', salesperson_union_id: options.owner ?? 'sales', workflow_status: status,
    sku: 'SKU-1', created_at: '2026-10-30T00:00:00Z',
    payload: { mabangOrder: 'OLD', fields: { 马帮订单: 'LEGACY', 备注: '保留' }, remark: '原备注', supplier: '原供应商' },
  }
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'sales', user_id: 'user', gray_enabled: true }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: (values?.[2] === 'production.order.edit_sales' && options.policy === false) || values?.[2] === 'production.order.edit_follower' ? [] : [{ code: options.role ?? 'sales' }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [row] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionOrderSaveRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  t.after(() => app.close())
  const save = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: '/api/production-workspace/order', headers: { cookie: 'test_session=test' }, payload })
  return { queries, row, save }
}

test('business owner updates Mabang without changing workflow, other fields, audit or remote delivery', async (t) => {
  for (const status of ['待指派跟单员', '待提交CAD', '工费确认中', '待合同下单', '已完成', '已作废', '退货']) {
    for (const remote of [false, true]) {
      const f = await fixture(t, status, { remote, voided: status === '已作废', returned: status === '退货' })
      const response = await f.save({ mabangOrder: ' NEW ' })
      assert.equal(response.statusCode, 200, status + ': ' + response.body)
      const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
      const payload = update.values?.[1] as typeof f.row.payload
      assert.equal(payload.mabangOrder, 'NEW')
      assert.equal(payload.remark, '原备注')
      assert.equal(payload.supplier, '原供应商')
      assert.ok(!update.sql.includes('workflow_status'))
      assert.ok(f.queries.some(({ sql }) => sql.includes('production_order.fields.save')))
      assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
      const outbox = f.queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))
      if (remote) assert.deepEqual((outbox?.values?.[1] as { fields: unknown }).fields, { 马帮订单: 'NEW' })
      else assert.equal(outbox, undefined)
    }
  }
})

test('clear and text zero persist without falling back to old synchronized number', async (t) => {
  for (const value of ['', '0']) {
    const f = await fixture(t, '工费确认中', { remote: true })
    const response = await f.save({ mabangOrder: value })
    assert.equal(response.statusCode, 200, response.body)
    const payload = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.values?.[1] as typeof f.row.payload
    assert.equal(payload.mabangOrder, value)
    assert.equal(payload.fields.马帮订单, value)
    assert.equal(payload.fields.备注, '保留')
  }
})

test('Mabang exception never unlocks other business fields or attachments', async (t) => {
  for (const extra of [{ remark: '越权' }, { sku: '越权' }, { salePrice: 10 }, { followerRequirements: '越权' }, { removeAttachments: [{ slot: 'productImages', fileToken: 'token' }] }]) {
    const f = await fixture(t, '工费确认中')
    const response = await f.save({ mabangOrder: 'NEW', ...extra })
    assert.ok([403, 409].includes(response.statusCode), response.body)
    assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql === 'COMMIT'))
  }
})

test('Mabang still requires business ownership, role, field policy and valid input', async (t) => {
  for (const options of [{ owner: 'other' }, { role: 'production_reader' }, { role: 'order_follower', owner: 'other' }, { policy: false }]) {
    const f = await fixture(t, '工费确认中', options)
    const response = await f.save({ mabangOrder: 'NEW' })
    assert.ok([403, 404, 409].includes(response.statusCode), response.body)
    assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')))
  }
  const admin = await fixture(t, '已作废', { role: 'super_admin', owner: 'other', voided: true })
  assert.equal((await admin.save({ mabangOrder: 'ADMIN' })).statusCode, 200)
  const invalid = await fixture(t, '工费确认中')
  for (const value of [null, 'x'.repeat(201)]) assert.equal((await invalid.save({ mabangOrder: value })).statusCode, 400)
})
