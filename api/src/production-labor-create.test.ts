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
import { createLocalLaborEntries } from './local-labor-entry-create.js'

async function fixture(role: string | string[], gray = true, policy = true, createRolePolicy?: string[]) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-labor-entry-'))
  let claim: { owner_union_id: string; request_fingerprint: string; order_ids: string[] } | null = null
  let localLaborClaim: { owner_union_id: string; request_fingerprint: string; order_ids: string[] } | null = null
  let localLaborStatus = '报价处理'
  let failLabor = false
  let trustedUserActive = true
  let trustedPolicyAllowed = true
  let deactivateTrustedAfterLaborInsert = false
  let revokeTrustedPolicyAfterLaborInsert = false
  const query = async (sql: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> => {
    queries.push({ sql, params })
    if (sql.replace(/\s+/g, ' ').includes('FROM users WHERE id = $1 AND feishu_union_id = $2 AND is_active = true')) {
      return { rows: trustedUserActive && params[0] === 'creator-id' && params[1] === 'on-creator'
        ? [{ user_id: 'creator-id', union_id: 'on-creator', name: '创建人', avatar_url: null, gray_enabled: true }]
        : [] }
    }
    if (sql.includes('FROM auth_sessions')) return { rows: [{ user_id: 'creator-id', union_id: 'on-creator', gray_enabled: gray }] }
    if (sql.includes('SELECT DISTINCT r.code')) {
      if (params[2] === 'labor.design_dev_order.create' && !trustedPolicyAllowed) return { rows: [] }
      return { rows: ['production.order.create', 'labor.design_dev_order.create'].includes(String(params[2])) && !policy ? [] : (params[2] === 'production.order.create' && createRolePolicy ? createRolePolicy : Array.isArray(role) ? role : [role]).map((code) => ({ code })) }
    }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: policy ? [{ action_key: 'production.order.create' }, { action_key: 'labor.design_dev_order.create' }] : [] }
    if (sql.includes('INSERT INTO manual_production_order_import_requests')) {
      if (claim) return { rows: [] }
      claim = { owner_union_id: String(params[1]), request_fingerprint: String(params[2]), order_ids: [] }
      return { rows: [claim] }
    }
    if (sql.includes('FROM manual_production_order_import_requests')) return { rows: claim ? [claim] : [] }
    if (sql.includes('UPDATE manual_production_order_import_requests') && claim) claim.order_ids = params[1] as string[]
    if (sql.includes('INSERT INTO design_dev_order_requests')) {
      if (localLaborClaim) return { rows: [] }
      localLaborClaim = { owner_union_id: String(params[1]), request_fingerprint: String(params[2]), order_ids: [] }
      return { rows: [localLaborClaim] }
    }
    if (sql.includes('FROM design_dev_order_requests')) return { rows: localLaborClaim ? [localLaborClaim] : [] }
    if (sql.includes('UPDATE design_dev_order_requests') && localLaborClaim) localLaborClaim.order_ids = params[1] as string[]
    if (sql.includes('FROM labor_fee_confirmations WHERE id = ANY')) return { rows: (params[0] as string[]).map((id) => ({ id, status: localLaborStatus, sync_status: 'synced' })) }
    if (sql === 'ROLLBACK') { claim = null; localLaborClaim = null }
    if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { 供应商名称: '供应商A', 采购员: 'on-buyer' } }, purchaser_union_id: 'on-buyer', purchaser_name: '采购员A' }] }
    if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'creator-id', name: '创建人' }] }
    if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'local-quote-id' }] }
    if (sql.includes('INSERT INTO labor_fee_confirmations')) {
      if (failLabor) throw new Error('simulated_labor_failure')
      localLaborStatus = String(params[5])
      if (deactivateTrustedAfterLaborInsert) trustedUserActive = false
      if (revokeTrustedPolicyAfterLaborInsert) trustedPolicyAllowed = false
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
  return {
    app, queries, directory, pool, config,
    fail: (value: boolean) => { failLabor = value },
    trustedUserActive: (value: boolean) => { trustedUserActive = value },
    deactivateTrustedAfterLaborInsert: () => { deactivateTrustedAfterLaborInsert = true },
    revokeTrustedPolicyAfterLaborInsert: () => { revokeTrustedPolicyAfterLaborInsert = true },
    cleanup: async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }) },
  }
}

function orderForm(orderType = '样品', overrides: Record<string, unknown> = {}) {
  const boundary = 'labor-production-test'
  const input = { sku: '', material: 'S925', style: '戒指', orderType, needsCadConfirmation: true, needsMold: true, urgency: '紧急', orderQuantity: '0', productionRequirements: '按图制作', remark: '', ...overrides }
  const lines = ['--' + boundary, 'Content-Disposition: form-data; name="payload"', '', JSON.stringify(input), '--' + boundary, 'Content-Disposition: form-data; name="productImages"; filename="image.png"', 'Content-Type: image/png', '', 'image', '--' + boundary + '--', '']
  return { headers: { cookie: 'session=test', 'idempotency-key': 'labor-entry-test', 'content-type': 'multipart/form-data; boundary=' + boundary }, payload: Buffer.from(lines.join(String.fromCharCode(13, 10))) }
}

function localLaborForm(origin: 'design_dev' | 'quoter', options: { sku?: string; supplier?: string; unitPrice?: string; image?: boolean; orderType?: string; customerName?: string; businessNote?: string; remark?: string } = {}) {
  const boundary = 'local-labor-entry'
  const imageFields = origin === 'design_dev' && options.image !== false ? ['labor-product-image'] : []
  const orders = [{
    origin,
    ...(origin === 'design_dev' ? { orderType: options.orderType ?? '样品' } : {}),
    sku: options.sku ?? 'SKU-DIRECT-1',
    style: '', productionRequirements: '', customerName: options.customerName ?? '', businessNote: options.businessNote ?? '', supplier: options.supplier ?? '', orderQuantity: '', unitPrice: options.unitPrice ?? '',
    remark: options.remark ?? '', gramWeight: '', castingWeight: '', imageFields, packagingImageFields: [], cadImageFields: [],
  }]
  const body = [
    `--${boundary}`, 'Content-Disposition: form-data; name="orders"', '', JSON.stringify(orders),
    ...(imageFields.length ? [`--${boundary}`, 'Content-Disposition: form-data; name="labor-product-image"; filename="product.png"', 'Content-Type: image/png', '', 'image-content'] : []),
    `--${boundary}--`, '',
  ].join('\r\n')
  return { headers: { cookie: 'session=test', 'idempotency-key': `direct-${origin}`, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.from(body) }
}

async function createTrustedLaborEntry(f: Awaited<ReturnType<typeof fixture>>) {
  const user = { userId: 'creator-id', unionId: 'on-creator', name: '创建人', avatarUrl: null, actingAsRole: null, grayEnabled: true }
  const order = {
    origin: 'design_dev', sku: 'SKU-EXTERNAL-1', orderType: '样品', style: '', productionRequirements: '',
    customerName: '', businessNote: '', supplier: '', orderQuantity: '', unitPrice: '', remark: '', gramWeight: '', castingWeight: '',
    imageFields: ['product-image'], packagingImageFields: [], cadImageFields: [],
    images: [{ filename: 'product.png', mimetype: 'image/png', buffer: Buffer.from('product') }], packagingImages: [], cadImages: [],
  }
  return createLocalLaborEntries(
    f.pool,
    f.config,
    user,
    [order] as never,
    {} as never,
    { key: 'trusted-labor-test', fingerprint: 'trusted-labor-test-fingerprint' },
    { app: 'jewelry-ai', user },
  )
}

test('design-development business fields are stored apart from supplier notes', async () => {
  const f = await fixture('design_dev')
  try {
    const response = await f.app.inject({
      method: 'POST',
      url: '/api/labor-fee-confirmations/design-dev-orders',
      ...localLaborForm('design_dev', { customerName: '珠宝客户甲', businessNote: '画图时保留镂空结构', remark: '供应商按此备注加工' }),
    })
    assert.equal(response.statusCode, 200, response.body)
    const quote = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))!
    const labor = f.queries.find(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations'))!
    const supplierNote = f.queries.find(({ sql }) => sql.includes("'supplier_note'"))!
    for (const payload of [quote.params[4], labor.params[4]]) {
      const fields = JSON.parse(String(payload)).fields as Record<string, unknown>
      assert.equal(fields.客户名称, '珠宝客户甲')
      assert.equal(fields.业务备注, '画图时保留镂空结构')
    }
    assert.equal(supplierNote.params[3], '供应商按此备注加工')
  } finally { await f.cleanup() }
})

for (const revoke of ['deactivate', 'policy'] as const) test(`trusted token identity revoked during transaction by ${revoke} is rolled back`, async () => {
  const f = await fixture('design_dev')
  try {
    if (revoke === 'deactivate') f.deactivateTrustedAfterLaborInsert()
    else f.revokeTrustedPolicyAfterLaborInsert()
    await assert.rejects(() => createTrustedLaborEntry(f), (error: unknown) => error instanceof Error && error.message === 'design_dev_order_forbidden')
    assert.ok(f.queries.some(({ sql }) => sql.replace(/\s+/g, ' ').includes('FROM users WHERE id = $1 AND feishu_union_id = $2 AND is_active = true')))
    assert.ok(f.queries.some(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')))
    assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
    assert.equal(f.queries.some(({ sql }) => sql === 'COMMIT'), false)
  } finally { await f.cleanup() }
})

for (const orderType of ['样品', '大货']) test(`direct design labor saves ${orderType} in labor and contract without creating production`, async () => {
  const f = await fixture('design_dev')
  try {
    const input = localLaborForm('design_dev', { orderType })
    const response = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...input })
    assert.equal(response.statusCode, 200, response.body)
    const quote = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))!
    const labor = f.queries.find(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations'))!
    const contract = f.queries.find(({ sql }) => sql.includes('INSERT INTO supplier_contracts'))!
    assert.deepEqual(JSON.parse(String(quote.params[4])).fields.订单类型, [orderType])
    assert.deepEqual(JSON.parse(String(labor.params[4])).fields.订单类型, [orderType])
    assert.deepEqual(JSON.parse(String(contract.params[3])).fields.订单类型, [orderType])
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
    const conflict = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm('design_dev', { orderType: orderType === '样品' ? '大货' : '样品' }) })
    assert.equal(conflict.statusCode, 409)
  } finally { await f.cleanup() }
})

for (const orderType of ['', '未知']) test(`direct design labor refuses order type ${JSON.stringify(orderType)} before writing`, async () => {
  const f = await fixture('design_dev')
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm('design_dev', { orderType }) })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN'), false)
  } finally { await f.cleanup() }
})

for (const [origin, role, expectedStatus] of [
  ['design_dev', ['design_dev'], '报价处理'],
  ['design_dev', ['design_dev', 'quoter'], '报价处理'],
  ['design_dev', ['super_admin', 'quoter'], '报价处理'],
] as const) test(`${origin} directly creates a local labor record assigned to its creator`, async () => {
  const f = await fixture([...role])
  try {
    const input = localLaborForm(origin, { unitPrice: '0' })
    const response = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...input })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().records.map((record: { status: string }) => record.status), [expectedStatus])
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages') || sql.includes('INSERT INTO jobs')), false)
    const quote = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))!
    const quoteFields = JSON.parse(String(quote.params[4])).fields as Record<string, unknown>
    assert.deepEqual(quoteFields.报价员, [{ id: 'on-creator', id_type: 'union_id', name: '创建人' }])
    assert.equal(quoteFields.确认工费状态, expectedStatus)
    assert.equal(quote.params[1], 'on-creator')
    assert.match(quote.sql, /source_table_id/)
    assert.match(quote.sql, /'labor_fee_confirmations', NULL/)
    const labor = f.queries.find(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations'))!
    assert.equal(labor.params[2], 'creator-id')
    assert.equal(labor.params[3], 0)
    assert.equal(labor.params[5], expectedStatus)
    assert.equal(quote.params[5], expectedStatus)
    assert.equal(JSON.parse(String(labor.params[4])).fields.确认工费状态, expectedStatus)
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO supplier_contracts')), true)
    assert.equal(f.queries.some(({ sql }) => sql.includes("'labor.submit_review'")), false)
    const files = await fs.readdir(f.directory, { recursive: true, withFileTypes: true })
    assert.equal(files.filter((entry) => entry.isFile()).length, origin === 'design_dev' ? 1 : 0)
    const replay = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...input })
    assert.equal(replay.statusCode, 200, replay.body)
    assert.equal(replay.json().created, 1)
    assert.equal(replay.json().records[0].orderId, 'local-labor-id')
    assert.equal(replay.json().records[0].status, expectedStatus)
    assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO production_quotes')).length, 1)
    assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')).length, 1)
    const conflict = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm(origin, { unitPrice: '1' }) })
    assert.equal(conflict.statusCode, 409)
    assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')).length, 1)
  } finally { await f.cleanup() }
})

for (const origin of ['design_dev'] as const) {
  test(`${origin} creates local labor without gray and retains the action policy boundary`, async () => {
    for (const allowed of [true, false]) {
      const f = await fixture(origin, false, allowed)
      try {
        const response = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm(origin) })
        assert.equal(response.statusCode, allowed ? 200 : 403, response.body)
        assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')), allowed)
      } finally { await f.cleanup() }
    }
  })
  test(`${origin} cannot use the other creation identity`, async () => {
    const f = await fixture(origin)
    try {
      const response = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm(origin === 'design_dev' ? 'quoter' : 'design_dev') })
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')), false)
    } finally { await f.cleanup() }
  })
}

for (const gray of [false, true]) for (const roles of [['quoter'], ['quoter', 'sales']]) {
  for (const origin of ['quoter', 'design_dev'] as const) {
    test(`${roles.join('+')} cannot create ${origin} labor, gray=${gray}, even with a published policy`, async () => {
      const f = await fixture(roles, gray)
      try {
        const response = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm(origin) })
        assert.equal(response.statusCode, 403, response.body)
        assert.equal(response.json().error, 'design_dev_order_forbidden')
        assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN' || /\bINSERT\b/.test(sql)), false)
        const files = await fs.readdir(f.directory, { recursive: true, withFileTypes: true })
        assert.equal(files.some((entry) => entry.isFile()), false)
      } finally { await f.cleanup() }
    })
  }
}

for (const roles of [['design_dev'], ['design_dev', 'quoter'], ['super_admin'], ['super_admin', 'quoter']]) {
  test(`${roles.join('+')} cannot submit the retired quoter creation origin`, async () => {
    const f = await fixture(roles)
    try {
      const response = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm('quoter') })
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().error, 'design_dev_order_origin_forbidden')
      assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN' || /\bINSERT\b/.test(sql)), false)
    } finally { await f.cleanup() }
  })
}

for (const [origin, options, expected] of [
  ['design_dev', { image: false }, 'design_dev_orders_invalid'],
  ['design_dev', { sku: '' }, 'design_dev_orders_invalid'],
  ['design_dev', { unitPrice: '-1' }, 'design_dev_order_unit_price_invalid'],
  ['design_dev', { supplier: '不在名册的供应商' }, 'design_dev_supplier_not_in_roster'],
] as const) test(`local labor rejects ${expected} before committing a record`, async () => {
  const f = await fixture(origin)
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm(origin, options) })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error, expected)
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')), false)
    assert.equal(f.queries.some(({ sql }) => sql === 'COMMIT'), false)
  } finally { await f.cleanup() }
})

test('local labor creation rolls back database work and removes uploaded files when labor insert fails', async () => {
  const f = await fixture('design_dev')
  try {
    f.fail(true)
    const failed = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm('design_dev') })
    assert.equal(failed.statusCode, 500)
    assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
    const files = await fs.readdir(f.directory, { recursive: true, withFileTypes: true })
    assert.equal(files.filter((entry) => entry.isFile()).length, 0)
    f.fail(false)
    const retry = await f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/design-dev-orders', ...localLaborForm('design_dev') })
    assert.equal(retry.statusCode, 200, retry.body)
  } finally { await f.cleanup() }
})

for (const role of ['design_dev', 'quoter']) {
  test(role + ' no longer creates a production order from the production workspace', async () => {
    const f = await fixture(role)
    try {
      const list = await f.app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'session=test' } })
      assert.equal(list.statusCode, 200)
      assert.equal(list.json().permissions.createManual, false)
      assert.deepEqual(list.json().permissions.creationRoles, [])
      const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm() })
      assert.equal(result.statusCode, 403)
      assert.equal(result.json().error, 'production_order_creation_role_invalid')
      assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
    } finally { await f.cleanup() }
  })
  for (const gray of [false, true]) test(role + ' respects gray=' + gray + ' and denied policy', async () => {
    const f = await fixture(role, gray, false)
    try {
      const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm() })
      assert.equal(result.statusCode, gray ? 403 : 423)
      assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
    } finally { await f.cleanup() }
  })
}

for (const creationRole of ['design_dev', 'quoter']) test('super admin cannot create a production order as ' + creationRole, async () => {
  const f = await fixture(['super_admin', 'sales', 'design_dev', 'quoter'])
  try {
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', { creationRole }) })
    assert.equal(result.statusCode, 403)
    assert.equal(result.json().error, 'production_order_creation_role_invalid')
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})
for (const requested of [undefined, 'design_dev', 'sales', 'quoter']) test('design developer with multiple roles is locked for request ' + String(requested), async () => {
  const f = await fixture(['sales', 'design_dev', 'quoter'])
  try {
    const list = await f.app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'session=test' } })
    assert.deepEqual(list.json().permissions.creationRoles, [])
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', requested ? { creationRole: requested } : {}) })
    assert.equal(result.statusCode, 403, result.body)
    assert.equal(result.json().error, 'production_order_creation_role_invalid')
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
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
for (const [roles, requested] of [[['sales'], 'quoter'], [['quoter'], 'sales']] as const) test('reject unauthorized identity ' + String(requested), async () => {
  const f = await fixture([...roles])
  try {
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', requested ? { creationRole: requested } : {}) })
    assert.equal(result.statusCode, 403)
    assert.equal(result.json().error, 'production_order_creation_role_invalid')
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})
for (const creationRole of ['design_dev', 'quoter'] as const) test(creationRole + ' no longer creates a production order through the production endpoint', async () => {
  const f = await fixture(creationRole)
  try {
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', { creationRole, supplier: '供应商A' }) })
    assert.equal(result.statusCode, 403)
    assert.equal(result.json().error, 'production_order_creation_role_invalid')
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})
test('reject cross-identity financial fields before writes', async () => {
  const f = await fixture('sales')
  try {
    const result = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...orderForm('样品', { creationRole: 'sales', needsProductImages: false, supplierUnitPrice: '12' }) })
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
