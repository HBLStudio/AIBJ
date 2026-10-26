import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { loadConfig } from '../../shared/config.js'
import { registerProductionManualCreateRoute } from './production-order-manual.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'
import { registerDesignDevOrderRoutes } from './design-dev-orders.js'

async function fixture(role: string | string[], gray = true, policy = true, createRolePolicy?: string[]) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-labor-entry-'))
  let claim: { owner_union_id: string; request_fingerprint: string; order_ids: string[] } | null = null
  let failLabor = false
  const query = async (sql: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ user_id: 'creator-id', union_id: 'on-creator', gray_enabled: gray }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: params[2] === 'production.order.create' && !policy ? [] : (params[2] === 'production.order.create' && createRolePolicy ? createRolePolicy : Array.isArray(role) ? role : [role]).map((code) => ({ code })) }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: policy ? [{ action_key: 'production.order.create' }] : [] }
    if (sql.includes('INSERT INTO manual_production_order_import_requests')) {
      if (claim) return { rows: [] }
      claim = { owner_union_id: String(params[1]), request_fingerprint: String(params[2]), order_ids: [] }
      return { rows: [claim] }
    }
    if (sql.includes('FROM manual_production_order_import_requests')) return { rows: claim ? [claim] : [] }
    if (sql.includes('UPDATE manual_production_order_import_requests') && claim) claim.order_ids = params[1] as string[]
    if (sql === 'ROLLBACK') claim = null
    if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { 供应商名称: '供应商A', 采购员: 'on-buyer' } }, purchaser_union_id: 'on-buyer', purchaser_name: '采购员A' }] }
    if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'creator-id', name: '创建人' }] }
    if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'local-quote-id' }] }
    if (sql.includes('INSERT INTO labor_fee_confirmations')) {
      if (failLabor) throw new Error('simulated_labor_failure')
      return { rows: [{ id: 'local-labor-id' }] }
    }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'session', BUSINESS_DATA_DIR: directory })
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionManualCreateRoute(app, config, pool)
  await registerProductionListRoutes(app, config, pool)
  await registerDesignDevOrderRoutes(app, config, pool)
  return { app, queries, directory, fail: (value: boolean) => { failLabor = value }, cleanup: async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }) } }
}

function orderForm(orderType = '样品', overrides: Record<string, unknown> = {}) {
  const boundary = 'labor-production-test'
  const input = { sku: '', material: 'S925', style: '戒指', orderType, needsCadConfirmation: true, needsMold: true, urgency: '紧急', orderQuantity: '0', productionRequirements: '按图制作', remark: '', ...overrides }
  const lines = ['--' + boundary, 'Content-Disposition: form-data; name="payload"', '', JSON.stringify(input), '--' + boundary, 'Content-Disposition: form-data; name="productImages"; filename="image.png"', 'Content-Type: image/png', '', 'image', '--' + boundary + '--', '']
  return { headers: { cookie: 'session=test', 'idempotency-key': 'labor-entry-test', 'content-type': 'multipart/form-data; boundary=' + boundary }, payload: Buffer.from(lines.join(String.fromCharCode(13, 10))) }
}

for (const role of ['design_dev', 'quoter']) {
  for (const type of ['样品', '大货']) {
    test(role + ' creates normal ' + type + ' directly in labor with idempotent replay', async () => {
      const f = await fixture(role)
      try {
        const list = await f.app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'session=test' } })
        assert.equal(list.statusCode, 200)
        assert.equal(list.json().permissions.createManual, true)
        const legacy = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', headers: { cookie: 'session=test' }, payload: {} })
        assert.equal(legacy.statusCode, 409)
        assert.equal(legacy.json().error, 'production_order_use_workspace')
        const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm(type) })
        assert.equal(result.statusCode, 201, result.body)
        const order = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!
        assert.match(order.sql, /'manual'/)
        assert.equal(order.params[4], 'on-creator')
        assert.equal(order.params[7], '工费确认中')
        const payload = order.params[3] as Record<string, unknown>
        assert.equal(payload.productionFlow, 'local')
        assert.equal(payload.origin, 'test')
        assert.equal(payload.creationRole, role)
        assert.equal(payload.workflowEntry, 'labor')
        assert.equal(payload.needsCadConfirmation, false)
        assert.equal(payload.needsMold, type === '大货')
        assert.equal(payload.orderQuantity, 0)
        const quote = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))!
        assert.equal(quote.params[0], result.json().orderId)
        assert.equal(quote.params[1], 'on-creator')
        assert.equal(quote.params[2], null)
        assert.equal(quote.params[5], '报价处理')
        assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO supplier_contracts')).length, 1)
        assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO jobs') || sql.includes('INSERT INTO outbox_messages')), false)
        const replay = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm(type) })
        assert.equal(replay.statusCode, 201)
        assert.equal(replay.json().replayed, true)
        assert.equal(replay.json().orderId, result.json().orderId)
        assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO production_orders')).length, 1)
      } finally { await f.cleanup() }
    })
  }
  for (const gray of [false, true]) test(role + ' respects gray=' + gray + ' and denied policy', async () => {
    const f = await fixture(role, gray, false)
    try {
      const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm() })
      assert.equal(result.statusCode, gray ? 403 : 423)
      assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
    } finally { await f.cleanup() }
  })
}

test('labor failure rolls back the production order and files; same request can retry', async () => {
  const f = await fixture('design_dev')
  try {
    f.fail(true)
    const failed = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm() })
    assert.equal(failed.statusCode, 500)
    assert.equal(f.queries.some(({ sql }) => sql === 'COMMIT'), false)
    assert.equal(f.queries.some(({ sql }) => sql === 'ROLLBACK'), true)
    const paths = await fs.readdir(f.directory, { recursive: true, withFileTypes: true })
    assert.equal(paths.filter((entry) => entry.isFile()).length, 0)
    f.fail(false)
    const retry = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm() })
    assert.equal(retry.statusCode, 201)
  } finally { await f.cleanup() }
})

for (const creationRole of ['sales', 'design_dev', 'quoter']) test('super admin explicitly creates as ' + creationRole, async () => {
  const f = await fixture(['super_admin', 'sales', 'design_dev', 'quoter'])
  try {
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', { creationRole }) })
    assert.equal(result.statusCode, 201, result.body)
    const order = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!
    assert.equal((order.params[3] as Record<string, unknown>).creationRole, creationRole)
    assert.equal(order.params[7], creationRole === 'sales' ? '待指派跟单员' : '工费确认中')
    assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')).length, creationRole === 'sales' ? 0 : 1)
  } finally { await f.cleanup() }
})
for (const requested of [undefined, 'design_dev', 'sales', 'quoter']) test('design developer with multiple roles is locked for request ' + String(requested), async () => {
  const f = await fixture(['sales', 'design_dev', 'quoter'])
  try {
    const list = await f.app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'session=test' } })
    assert.deepEqual(list.json().permissions.creationRoles, ['design_dev'])
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', requested ? { creationRole: requested } : {}) })
    const allowed = requested === undefined || requested === 'design_dev'
    assert.equal(result.statusCode, allowed ? 201 : 403, result.body)
    const order = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))
    if (allowed) {
      assert.equal((order!.params[3] as Record<string, unknown>).creationRole, 'design_dev')
      assert.equal(order!.params[7], '工费确认中')
    } else {
      assert.equal(result.json().error, 'production_order_creation_role_invalid')
      assert.equal(order, undefined)
    }
  } finally { await f.cleanup() }
})
test('design identity cannot fall back to sales when design creation policy is denied', async () => {
  const f = await fixture(['sales', 'design_dev', 'quoter'], true, true, ['sales', 'quoter'])
  try {
    const list = await f.app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'session=test' } })
    assert.deepEqual(list.json().permissions.creationRoles, [])
    assert.equal(list.json().permissions.createManual, false)
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', { creationRole: 'sales' }) })
    assert.equal(result.statusCode, 403)
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})
for (const [roles, requested] of [[['sales'], 'quoter'], [['quoter'], 'sales'], [['sales', 'quoter'], undefined]] as const) test('reject unauthorized or omitted ambiguous identity ' + String(requested), async () => {
  const f = await fixture([...roles])
  try {
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', requested ? { creationRole: requested } : {}) })
    assert.equal(result.statusCode, 403)
    assert.equal(result.json().error, 'production_order_creation_role_invalid')
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})
for (const creationRole of ['design_dev', 'quoter'] as const) test(creationRole + ' retains source amount and valid supplier in one transaction', async () => {
  const f = await fixture(creationRole)
  try {
    const fields = creationRole === 'design_dev' ? { supplierUnitPrice: '0', supplierNote: '包装与供货要求', gramWeight: '1.2', importedTotal: '原表 0 元' } : { confirmedLaborFee: '0', castingWeight: '2.3', remark: '普通备注' }
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', { creationRole, supplier: '供应商A', ...fields }) })
    assert.equal(result.statusCode, 201, result.body)
    const quote = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))!
    assert.equal(quote.params[2], 'on-buyer')
    assert.equal(quote.params[3], '供应商A')
    const snapshot = (JSON.parse(String(quote.params[4])) as { fields: Record<string, unknown> }).fields
    assert.equal(snapshot.确认工费状态, '报价处理')
    assert.equal(snapshot[creationRole === 'design_dev' ? '克重' : '倒模重量'], creationRole === 'design_dev' ? '1.2' : '2.3')
    assert.equal(f.queries.find(({ sql }) => sql.startsWith('UPDATE labor_fee_confirmations SET final_price'))?.params[1], 0)
    assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO labor_comments')).length, creationRole === 'design_dev' ? 1 : 0)
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO supplier_contracts')), true)
  } finally { await f.cleanup() }
})
test('reject cross-identity financial fields before writes', async () => {
  const f = await fixture('sales')
  try {
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', { creationRole: 'sales', supplierUnitPrice: '12' }) })
    assert.equal(result.statusCode, 400)
    assert.equal(result.json().error, 'production_order_identity_field_invalid')
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})

test('published policy for one identity cannot authorize a different selected identity', async () => {
  const f = await fixture(['sales', 'quoter'], true, true, ['sales'])
  try {
    const list = await f.app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'session=test' } })
    assert.deepEqual(list.json().permissions.creationRoles, ['sales'])
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', { creationRole: 'quoter' }) })
    assert.equal(result.statusCode, 403)
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})
test('reject attachment slots belonging to another identity', async () => {
  const f = await fixture('sales')
  try {
    const form = orderForm('样品', { creationRole: 'sales' })
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...form, payload: Buffer.from(form.payload.toString().replace('name="productImages"', 'name="cadImages"')) })
    assert.equal(result.statusCode, 400)
    assert.equal(result.json().error, 'production_order_identity_attachment_invalid')
  } finally { await f.cleanup() }
})
