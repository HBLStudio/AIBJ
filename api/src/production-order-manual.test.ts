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

async function fixture(options: { gray?: boolean; policy?: boolean; testOnly?: boolean; notificationFailure?: boolean; followerOnly?: boolean; fileSize?: number; missingExchangeRate?: boolean } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  let released = false
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-manual-test-'))
  const query = async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ user_id: 'sales-id', union_id: 'on-sales', gray_enabled: options.gray ?? true }] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: options.policy === false ? [] : [{ action_key: 'production.order.create' }] }
    if (sql.includes('SELECT rate_to_rmb::text')) return { rows: options.missingExchangeRate ? [] : [{ rate_to_rmb: '8.00000000' }] }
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
  await app.register(multipart, { limits: { files: 100, fileSize: options.fileSize ?? 16 * 1024 * 1024, fields: 20 } })
  await registerProductionManualCreateRoute(app, config, pool)
  await registerProductionListRoutes(app, config, pool)
  return { app, queries, directory, cleanup: async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }) } }
}

const headers = { cookie: 'test_session=test' }
const input = { handlerId: 'on-follow', sku: 'MANUAL-1', material: 'S925', style: '戒指', productionRequirements: '本地生产要求', orderType: '样品', needsCadConfirmation: true, needsProductImages: true, needsMold: true, urgency: '正常交期', orderQuantity: '1' }

test('manual grid persists product images above 16MB and verifies every uploaded byte', async () => {
  const f = await fixture()
  try {
    const form = formPayload()
    const image = Buffer.alloc(17 * 1024 * 1024, 65)
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...form, payload: Buffer.concat([
      Buffer.from(form.payload.toString().split('image-bytes')[0]), image,
      Buffer.from(form.payload.toString().split('image-bytes')[1]),
    ]) })
    assert.equal(response.statusCode, 201, response.body)
    const asset = f.queries.find(({ sql }) => sql.includes('INSERT INTO file_assets'))!
    assert.equal(asset.params[4], image.length)
    assert.deepEqual(await fs.readFile(path.join(f.directory, String(asset.params[1]))), image)
  } finally { await f.cleanup() }
})

test('manual grid still rejects other attachment types above their combined byte limit', async () => {
  const f = await fixture()
  try {
    const form = formPayload()
    const boundaryEnd = Buffer.from('--aibj-manual-boundary--\r\n')
    const payload = Buffer.concat([
      form.payload.subarray(0, form.payload.length - boundaryEnd.length),
      Buffer.from('--aibj-manual-boundary\r\nContent-Disposition: form-data; name="customerLogos"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n'),
      Buffer.alloc(17 * 1024 * 1024, 65), Buffer.from('\r\n'), boundaryEnd,
    ])
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...form, payload })
    assert.equal(response.statusCode, 413, response.body)
    assert.equal(response.json().error, 'production_order_attachments_too_large')
    assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN'), false)
    assert.deepEqual(await fs.readdir(f.directory), [])
  } finally { await f.cleanup() }
})

test('manual grid creation accepts arbitrary DXF attachments and preserves their metadata', async () => {
  const f = await fixture()
  try {
    const files = [{ name: 'drawing.pdf', type: 'application/pdf' }, { name: 'logo.ai', type: 'application/postscript' }, { name: 'README', type: 'application/octet-stream' }]
    const form = formPayload()
    const end = '--aibj-manual-boundary--\r\n'
    const added = files.map((file) => `--aibj-manual-boundary\r\nContent-Disposition: form-data; name="dxfFiles"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\nfile-bytes\r\n`).join('')
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...form, payload: Buffer.from(form.payload.toString().replace(end, added + end)) })
    assert.equal(response.statusCode, 201, response.body)
    const saved = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!.params[3] as Record<string, unknown>
    assert.deepEqual((saved.dxfFiles as Array<Record<string, unknown>>).map(({ name, content_type }) => ({ name, type: content_type })), files)
  } finally { await f.cleanup() }
})

function formPayload(fields: Record<string, unknown> = input) {
  const boundary = 'aibj-manual-boundary'
  return {
    headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(fields)}\r\n--${boundary}\r\nContent-Disposition: form-data; name="productImages"; filename="product.png"\r\nContent-Type: image/png\r\n\r\nimage-bytes\r\n--${boundary}--\r\n`),
  }
}

test('bead creation persists skipped workflow choices and waits only for assignment or follower SKU', async () => {
  for (const handlerId of ['', 'on-follow']) {
    const f = await fixture()
    try {
      const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({
        ...input, orderType: '串珠款', handlerId, needsCadConfirmation: undefined, needsMold: undefined,
      }) })
      assert.equal(response.statusCode, 201, response.body)
      const saved = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!
      assert.equal(saved.params[6], '串珠款')
      assert.equal(saved.params[7], handlerId ? '待跟单填写SKU' : '待指派跟单员')
      assert.equal((saved.params[3] as Record<string, unknown>).needsCadConfirmation, false)
      assert.equal((saved.params[3] as Record<string, unknown>).needsMold, false)
      assert.equal(f.queries.some(({ sql }) => /INSERT INTO (production_quotes|labor_confirmations|supplier_contracts)/.test(sql)), false)
    } finally { await f.cleanup() }
  }
})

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
      assert.equal(payload.material, 'S925')
      assert.equal(payload.style, '戒指')
      assert.equal(payload.needsMold, false)
      assert.equal(payload.saleCurrency, 'USD')
      assert.equal(payload.salePrice, null)
      assert.equal(payload.salePriceRmb, null)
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

test('manual create accepts an empty business SKU', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, sku: '' }) })
    assert.equal(response.statusCode, 201)
    const insert = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!
    const payload = insert.params[3] as Record<string, unknown>
    assert.equal(payload.sku, '')
    assert.equal(insert.params[5], '')
  } finally { await f.cleanup() }
})

test('manual create snapshots selected currency, monthly rate and converted RMB price', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, salePrice: '10', saleCurrency: 'EUR' }) })
    assert.equal(response.statusCode, 201)
    const insert = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!
    const payload = insert.params[3] as Record<string, unknown>
    assert.equal(payload.salePrice, 10)
    assert.equal(payload.saleCurrency, 'EUR')
    assert.equal(payload.saleExchangeRate, 8)
    assert.equal(typeof payload.saleExchangeRateMonth, 'string')
    assert.equal(payload.salePriceRmb, 80)
  } finally { await f.cleanup() }
})

test('manual create rejects a missing monthly exchange rate before creating local data', async () => {
  const f = await fixture({ missingExchangeRate: true })
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, salePrice: '10', saleCurrency: 'EUR' }) })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error, 'production_order_exchange_rate_missing')
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})

test('manual bulk create requires an explicit mold confirmation choice', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, orderType: '大货', needsMold: undefined }) })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error, 'production_order_needs_mold_required')
    assert.equal(response.json().field, 'needsMold')
    assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN' || sql.includes('INSERT INTO production_orders')), false)
  } finally { await f.cleanup() }
})

test('manual sample and bulk create require an explicit CAD confirmation choice', async () => {
  for (const orderType of ['样品', '大货']) {
    const f = await fixture()
    try {
      const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, orderType, needsCadConfirmation: undefined, needsMold: orderType === '大货' ? true : undefined }) })
      assert.equal(response.statusCode, 400)
      assert.equal(response.json().error, 'production_order_needs_cad_confirmation_required')
      assert.equal(response.json().field, 'needsCadConfirmation')
      assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN' || sql.includes('INSERT INTO production_orders')), false)
    } finally { await f.cleanup() }
  }
})

test('manual orders that do not need CAD start at supplier confirmation after handler assignment', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, needsCadConfirmation: false }) })
    assert.equal(response.statusCode, 201)
    const insert = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!
    const payload = insert.params[3] as Record<string, unknown>
    assert.equal(payload.needsCadConfirmation, false)
    assert.equal(insert.params[7], '待确认供应商')
  } finally { await f.cleanup() }
})

test('manual sample and bulk creation distinguish a missing product-image choice from explicit no', async () => {
  for (const orderType of ['样品', '大货']) {
    const f = await fixture()
    try {
      const fields = { ...input, orderType, needsMold: false, orderQuantity: '0' }
      const missing = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...fields, needsProductImages: undefined }) })
      assert.equal(missing.statusCode, 400)
      assert.equal(missing.json().error, 'production_order_needs_product_images_required')
      assert.equal(missing.json().field, 'needsProductImages')
      assert.ok(missing.json().requestId)
      assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN'), false)
      const submitted = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...fields, needsProductImages: false }) })
      assert.equal(submitted.statusCode, 201, submitted.body)
      const saved = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!.params[3] as Record<string, unknown>
      assert.equal(saved.needsProductImages, false)
      assert.equal(saved.orderQuantity, 0)
    } finally { await f.cleanup() }
  }
})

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

for (const [field, value, code] of [
  ['sku', 'S'.repeat(201), 'production_order_sku_too_long'],
  ['productionRequirements', ' ', 'production_order_requirements_required'],
  ['orderType', '', 'production_order_type_required'],
  ['urgency', '', 'production_order_urgency_required'],
  ['urgency', '普通', 'production_order_urgency_required'],
  ['material', '', 'production_order_material_required'],
  ['material', '未知材质', 'production_order_material_invalid'],
  ['style', '', 'production_order_style_required'],
  ['style', '未知款式', 'production_order_style_invalid'],
  ['orderQuantity', '', 'production_order_quantity_required'],
  ['orderQuantity', 'NaN', 'production_order_quantity_invalid'],
  ['expectedQuantity', '-1', 'production_order_expected_quantity_invalid'],
  ['salePrice', 'Infinity', 'production_order_sale_price_invalid'],
  ['customerVersionFee', 'abc', 'production_order_customer_fee_invalid'],
  ['remark', 'R'.repeat(8001), 'production_order_remark_too_long'],
] as const) {
  test(`manual create identifies invalid ${field}: ${code} before writing`, async () => {
    const f = await fixture()
    try {
      const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, [field]: value }) })
      assert.equal(response.statusCode, 400)
      assert.equal(response.json().error, code)
      assert.equal(response.json().field, field)
      assert.ok(response.json().requestId)
      assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN' || sql.includes('INSERT INTO production_orders')), false)
      assert.deepEqual(await fs.readdir(f.directory), [])
    } finally { await f.cleanup() }
  })
}

test('manual create distinguishes corrupt payload and permits product images above the multipart default size', async () => {
  const f = await fixture({ fileSize: 2 })
  try {
    const form = formPayload()
    const malformed = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...form, payload: form.payload.toString().replace(JSON.stringify(input), '{bad-json') })
    assert.equal(malformed.statusCode, 400)
    assert.equal(malformed.json().error, 'production_order_payload_invalid')
    assert.ok(malformed.json().requestId)
    assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN'), false)
    const uploaded = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...form })
    assert.equal(uploaded.statusCode, 201, uploaded.body)
  } finally { await f.cleanup() }
})

test('manual create reports an incomplete multipart upload without writing an order', async () => {
  const f = await fixture()
  try {
    const form = formPayload()
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...form, payload: form.payload.subarray(0, form.payload.length - 35) })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error, 'production_order_upload_invalid')
    assert.ok(response.json().requestId)
    assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN'), false)
  } finally { await f.cleanup() }
})

test('manual create still accepts four small images, blank optional numbers and zero quantity', async () => {
  const f = await fixture()
  try {
    const form = formPayload({ ...input, orderQuantity: '0' })
    const extra = ['productImages', 'productImages', 'customerLogos'].map((slot) => `--aibj-manual-boundary\r\nContent-Disposition: form-data; name="${slot}"; filename="image.png"\r\nContent-Type: image/png\r\n\r\nimage-bytes\r\n`).join('')
    const payload = form.payload.toString().replace('--aibj-manual-boundary--', `${extra}--aibj-manual-boundary--`)
    const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...form, payload })
    assert.equal(response.statusCode, 201)
    const insert = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))!
    const saved = insert.params[3] as Record<string, unknown>
    assert.equal(saved.orderQuantity, 0)
    assert.equal(saved.expectedQuantity, null)
    assert.equal(saved.salePrice, null)
    assert.equal(saved.customerVersionFee, null)
    assert.equal((await fs.readdir(path.join(f.directory, 'production-order-assets', response.json().orderId))).length, 4)
  } finally { await f.cleanup() }
})


test('manual creation records assignment completion only when the workflow is already assigned', async () => {
  for (const handlerId of ['on-follow', '']) {
    const f = await fixture()
    try {
      const response = await f.app.inject({ method: 'POST', url: '/api/production-workspace', ...formPayload({ ...input, handlerId }) })
      assert.equal(response.statusCode, 201, response.body)
      const audit = f.queries.find(({ sql }) => sql.includes("'production_order.create_manual'"))!
      assert.equal((audit.params[3] as { assignmentCompleted: boolean }).assignmentCompleted, Boolean(handlerId))
    } finally { await f.cleanup() }
  }
})
