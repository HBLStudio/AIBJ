import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { getProductionSameOwnerPolicy, productionRecordAccess } from './production-same-owner-access.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const roleKeys: Record<string, string[]> = {
  sales: ['workspace.access', 'production.order.edit_sales', 'production.confirm_order', 'production.void'],
  order_follower: ['workspace.access', 'production.order.edit_follower', 'production.confirm_supplier', 'production.confirm_void'],
  production_reader: ['workspace.access'],
}

async function fixture(t: test.TestContext, role: string, deny?: string) {
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const assets = new Map<string, Record<string, unknown>>()
  const row = {
    id, salesperson_union_id: 'person', handler_union_id: 'person', workflow_status: '待指派跟单员',
    feishu_record_id: null, create_method: 'manual', cad_result: null, order_type: '大货',
    sku: 'BUSINESS', business_sku: 'BUSINESS', follower_sku: 'FOLLOWER', contract_status: null,
    created_at: '2026-11-01T00:00:00Z', product_images: [], row_height: null,
    payload: { followerSku: 'FOLLOWER', followerRequirements: '跟单要求', supplier: '供应商', needsCadConfirmation: true,
      orderQuantity: 10, needsMold: false, remark: '原业务备注', finalConfirmationImages: [] as unknown[] },
  }
  const query = async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'person', user_id: 'user', gray_enabled: true, acting_as_role: role }] }
    if (sql.includes('SELECT p.role_code')) {
      const requested = String(values[1])
      return { rows: roleKeys[requested]?.includes(String(values[2])) && values[2] !== deny ? [{ role_code: requested }] : [] }
    }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: (roleKeys[String(values[1])] ?? []).filter(key => key !== deny).map(action_key => ({ action_key })) }
    if (sql.includes('INSERT INTO file_assets')) assets.set(String(values[0]), { storage_path: values[1], original_name: values[2], content_type: values[3] })
    if (sql.includes('FROM file_assets WHERE id')) return { rows: assets.has(String(values[0])) ? [assets.get(String(values[0]))!] : [] }
    if (sql.includes('SELECT COUNT(*)::text AS count')) return { rows: [{ count: '1' }] }
    if (sql.includes("SELECT 'todo' AS view")) return { rows: [{ view: 'todo', count: '1' }] }
    if (sql.includes('SELECT COUNT(*)::text AS all_count')) return { rows: [{ all_count: '1' }] }
    if (sql.includes('FROM production_orders po')) return { rows: [{ ...row, list_payload: row.payload }] }
    if (sql.startsWith('UPDATE production_orders SET')) {
      if (values[1] && typeof values[1] === 'object') Object.assign(row.payload, values[1])
    }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    if (sql.startsWith('SELECT id, name FROM users')) return { rows: [{ id: 'quoter-id', name: '报价员' }] }
    if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { 供应商名称: '供应商' } }, purchaser_union_id: 'purchaser', purchaser_name: '采购员' }] }
    if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'local-quote' }] }
    if (sql.includes('INSERT INTO labor_fee_confirmations')) return { rows: [{ id: 'local-labor' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-same-owner-identity-'))
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: directory })
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionWorkspaceRoutes(app, config, pool)
  await registerProductionOrderSaveRoute(app, config, pool)
  t.after(async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }) })
  const request = (url = '', method: 'GET' | 'PATCH' | 'POST' = 'GET', payload?: unknown) =>
    app.inject({ url: '/api/production-workspace' + url, method, headers: { cookie: 'test_session=test' }, payload })
  return { app, pool, row, queries, request }
}

for (const role of ['sales', 'order_follower']) {
  test(`${role}: list and detail expose both responsibilities only on the actors same-person record`, async t => {
    const f = await fixture(t, role)
    const list = (await f.request()).json()
    assert.equal(list.records[0].followerSku, 'FOLLOWER')
    assert.equal(list.records[0].sameOwnerAccess.editSalesFields, true)
    assert.equal(list.records[0].sameOwnerAccess.editFollowerFields, true)
    assert.ok(list.records[0].actions.includes('confirm_supplier'))
    const detail = (await f.request('/' + id)).json()
    assert.equal(detail.payload.followerSku, 'FOLLOWER')
    assert.equal(detail.canEditSalesFields, true)
    assert.equal(detail.canEditFollowerFields, true)
    assert.equal(detail.canEditMabangOrder, true)
    assert.ok(detail.actions.includes('confirm_supplier'))
    f.row.handler_union_id = 'other'
    const changedList = (await f.request()).json()
    const other = changedList.records[0]
    assert.equal(other.sameOwnerAccess, undefined)
    assert.equal(changedList.permissions.canUseSameOwnerFields, false, 'do not request counterpart choices when the current page has no usable same-person record')
    if (role === 'sales') {
      assert.equal(other.followerSku, null)
      assert.equal(other.supplier, undefined)
      assert.ok(!other.actions.includes('confirm_supplier'))
    }
  })

  test(`${role}: saved final image is uploadable and readable; failure and changed ownership never allow a forbidden save`, async t => {
    const f = await fixture(t, role)
    const boundary = 'same-owner-boundary'
    const payload = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{"followerSku":"NEW","remark":"新备注"}\r\n--${boundary}\r\nContent-Disposition: form-data; name="finalConfirmationImages"; filename="final.png"\r\nContent-Type: image/png\r\n\r\nimage bytes\r\n--${boundary}--\r\n`)
    const response = await f.app.inject({ method: 'PATCH', url: '/api/production-workspace/' + id, headers: { cookie: 'test_session=test', 'content-type': 'multipart/form-data; boundary=' + boundary }, payload })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(f.row.payload.followerSku, 'NEW')
    assert.equal(f.row.payload.remark, '新备注')
    assert.equal(f.row.payload.finalConfirmationImages.length, 1)
    const assetId = (f.row.payload.finalConfirmationImages[0] as { asset_id: string }).asset_id
    const read = await f.request('/' + id + '/images/' + assetId)
    assert.equal(read.statusCode, 200)
    assert.equal(read.headers['content-type'], 'image/png')
    assert.equal(read.body, 'image bytes')
    f.row.handler_union_id = 'other'
    const result = await f.request('/' + id, 'PATCH', { followerSku: 'FORBIDDEN', remark: '拒绝夹带' })
    assert.ok([403, 404, 409].includes(result.statusCode), result.body)
    assert.equal(f.row.payload.followerSku, 'NEW')
  })
}

test('sales same-person order can confirm its supplier without switching identity or assigning', async t => {
  const f = await fixture(t, 'sales')
  f.row.payload.finalConfirmationImages = [{ asset_id: 'final', name: '确认图.png', content_type: 'image/png' }]
  const response = await f.request('/' + id + '/actions', 'POST', { action: 'confirm_supplier', supplier: '供应商', quoterUnionId: 'quoter', needLaborConfirmation: true })
  assert.equal(response.statusCode, 200, response.body)
  assert.ok(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_quotes')))
  assert.ok(!f.queries.some(({ sql }) => sql.includes('save_handler')))
})

test('both current and counterpart published editing policies remain mandatory and reader never gains write rights', async t => {
  for (const [role, deny] of [['sales', 'production.order.edit_sales'], ['sales', 'production.order.edit_follower'], ['sales', 'workspace.access'], ['production_reader', undefined]] as const) {
    const f = await fixture(t, role, deny)
    const keys = new Set((roleKeys[role] ?? []).filter(key => key !== deny))
    const policy = await getProductionSameOwnerPolicy(f.pool, { userId: 'user', unionId: 'person', actingAsRole: role }, new Set([role]), keys)
    assert.equal(policy, null, `${role}/${deny}`)
    assert.equal(productionRecordAccess(new Set([role]), keys, 'person', 'person', 'person', policy).sameOwnerAccess, undefined)
  }
})
