import test from 'node:test'
import assert from 'node:assert/strict'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { loadConfig } from '../../shared/config.js'
import { registerProductionOrderRoutes } from './production-orders.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { productionListExtraValues } from './production-order-list-extra-fields.js'

async function fixture(grayEnabled = true, directory?: string) {
  const quotes = new Map<string, Record<string, unknown>>([
    ['quote-1', { id: 'quote-1', owner_id: 'sales-user', status: 'approved', payload: { fields: { SKU: 'FIRST-SKU', 款式: '戒指', 材质: 'S925', 产品描述: '第一条生产要求', 产品图片: [{ asset_id: 'image-1' }], CAD图: [{ asset_id: 'cad-1', name: 'quote-cad.png' }] } } }],
    ['quote-2', { id: 'quote-2', owner_id: 'sales-user', status: 'approved', payload: { fields: { SKU: [{ text: 'SECOND-SKU' }], 款式: '耳钉', 材质: '14K', 产品描述: [{ text: '第二条生产要求' }] } } }],
    ['quote-unapproved', { id: 'quote-unapproved', owner_id: 'sales-user', status: 'quote_review' }],
    ['quote-other', { id: 'quote-other', owner_id: 'other-user', status: 'approved' }],
    ['quote-failed', { id: 'quote-failed', owner_id: 'sales-user', status: 'approved', payload: {} }],
  ])
  const orders = new Map<string, Record<string, unknown>>()
  const claims = new Map<string, Record<string, unknown>>()
  const queries: Array<{ sql: string; params: unknown[] }> = []
  let authenticated = true
  let role = 'sales'
  const query = async (sql: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: authenticated ? [{ union_id: 'on-sales', user_id: 'sales-user', gray_enabled: grayEnabled }] : [] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: role }] }
    if (sql.startsWith('SELECT gray_enabled')) return { rows: [{ gray_enabled: grayEnabled }] }
    if (sql.startsWith('SELECT q.id, q.owner_id')) return { rows: quotes.has(String(params[0])) ? [quotes.get(String(params[0]))!] : [] }
    if (sql.startsWith('SELECT calculation.inputs')) return { rows: [{ calculationInputs: null, calculationResult: params[0] === 'quote-1' ? '12' : '28', approvedAt: '2026-10-27T08:00:00Z', quoterName: '报价员' }] }
    if (sql.startsWith('SELECT version, status FROM quotes')) return { rows: [{ version: 1, status: quotes.get(String(params[0]))?.status }] }
    if (sql.includes('INSERT INTO production_order_requests')) {
      const key = String(params[0])
      if (claims.has(key)) return { rows: [] }
      const claim = { quote_id: params[1], owner_union_id: params[2], request_fingerprint: params[3], order_id: null }
      claims.set(key, claim)
      return { rows: [claim] }
    }
    if (sql.includes('FROM production_order_requests')) return { rows: [claims.get(String(params[0]))!] }
    if (sql.startsWith('UPDATE production_order_requests')) { claims.get(String(params[0]))!.order_id = params[1]; return { rows: [] } }
    if (sql.startsWith('SELECT status, sync_status FROM production_orders')) return { rows: [orders.get(String(params[0]))!] }
    if (sql.includes('INSERT INTO production_orders')) {
      if (params[1] === 'quote-failed') throw new Error('create_failed_for_test')
      orders.set(String(params[0]), { id: params[0], quote_id: params[1], quote_version: params[2], created_by: params[3], handler_union_id: params[4], payload: structuredClone(params[5]),
        create_method: 'quote_system', salesperson_union_id: params[6], sku: params[7], order_type: params[8], workflow_status: params[9], sync_status: params[10], status: 'created', feishu_record_id: null })
    }
    if (sql.startsWith('SELECT po.id, po.feishu_record_id') && sql.includes('FOR UPDATE')) return { rows: orders.has(String(params[0])) ? [structuredClone(orders.get(String(params[0]))!)] : [] }
    if (sql.startsWith('SELECT u.name FROM users')) return { rows: params[0] === 'on-follower' ? [{ name: '跟单员' }] : [] }
    if (sql.startsWith('SELECT 1 FROM users')) return { rows: [{ name: '跟单员' }] }
    if (sql.startsWith('UPDATE production_orders SET')) {
      const row = orders.get(String(params[0]))!
      row.payload = structuredClone(params[1])
      for (const assignment of sql.slice('UPDATE production_orders SET '.length).split(',')) {
        const [field, reference] = assignment.trim().split(' = ')
        if (['order_type', 'handler_union_id', 'workflow_status'].includes(field)) row[field] = params[Number(reference.slice(1).split(' ')[0]) - 1]
      }
    }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-test' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as never
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart, { limits: { files: 30, fileSize: 16 * 1024 * 1024 } })
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', ...(directory ? { BUSINESS_DATA_DIR: directory } : {}) })
  await registerProductionOrderRoutes(app, config, pool)
  await registerProductionWorkspaceRoutes(app, config, pool)
  const post = (url: string, payload: Record<string, unknown>, key?: string) => app.inject({ method: 'POST', url, headers: { cookie: 'test_session=test', ...(key ? { 'idempotency-key': key } : {}) }, payload })
  return { app, orders, queries, post, setAuthenticated: (value: boolean) => { authenticated = value }, setRole: (value: string) => { role = value } }
}

test('quote single creation accepts arbitrary file types in the DXF attachment slot', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-dxf-'))
  const f = await fixture(true, directory)
  try {
    const files = [{ name: 'drawing.pdf', type: 'application/pdf' }, { name: 'logo.ai', type: 'application/postscript' }, { name: 'README', type: 'application/octet-stream' }]
    const boundary = 'quote-dxf-boundary'
    const body = [`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify({ orderType: ['样品'], needsCadConfirmation: false })}\r\n`, ...files.map((file) => `--${boundary}\r\nContent-Disposition: form-data; name="dxfFiles"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\nfile-bytes\r\n`), `--${boundary}--\r\n`].join('')
    const response = await f.app.inject({ method: 'POST', url: '/api/quotes/quote-1/production-orders', headers: { cookie: 'test_session=test', 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.from(body) })
    assert.equal(response.statusCode, 200, response.body)
    const saved = [...f.orders.values()][0].payload as Record<string, unknown>
    assert.deepEqual((saved.dxfFiles as Array<Record<string, unknown>>).map(({ name, content_type }) => ({ name, type: content_type })), files)
  } finally { await f.app.close(); await fs.rm(directory, { recursive: true, force: true }) }
})

test('quote production creation inherits optional CAD, removes by identity and persists new CAD in the list column', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-cad-'))
  const f = await fixture(true, directory)
  try {
    const input = { orderType: ['样品'], needsCadConfirmation: false }
    for (const cadImageKeepIds of [['asset:missing'], ['asset:cad-1', 'asset:cad-1']]) {
      const invalid = await f.post('/api/quotes/quote-1/production-orders', { ...input, cadImageKeepIds })
      assert.equal(invalid.statusCode, 400, invalid.body)
      assert.equal(invalid.json().error, 'production_order_cad_images_invalid')
    }
    assert.equal(f.orders.size, 0)
    const withoutCad = await f.post('/api/quotes/quote-1/production-orders', { ...input, cadImageKeepIds: [] })
    assert.equal(withoutCad.statusCode, 200, withoutCad.body)
    assert.deepEqual((f.orders.get(withoutCad.json().orderId)!.payload as Record<string, unknown>).cadImages, [])
    const form = new FormData()
    form.append('payload', JSON.stringify({ ...input, cadImageKeepIds: ['asset:cad-1'] }))
    form.append('cadImages', new Blob(['new-cad'], { type: 'image/png' }), 'new-cad.png')
    const request = new Request('http://localhost', { method: 'POST', body: form })
    const response = await f.app.inject({ method: 'POST', url: '/api/quotes/quote-1/production-orders', headers: { cookie: 'test_session=test', 'content-type': request.headers.get('content-type')! }, payload: Buffer.from(await request.arrayBuffer()) })
    assert.equal(response.statusCode, 200, response.body)
    const saved = f.orders.get(response.json().orderId)!.payload as Record<string, unknown>
    const files = productionListExtraValues(response.json().orderId, saved, true).cadImages as Array<{ name: string; url: string }>
    assert.deepEqual(files.map(({ name }) => name), ['quote-cad.png', 'new-cad.png'])
    assert.ok(files.every(({ url }) => url.startsWith(`/api/production-workspace/${response.json().orderId}/images/`)))
    assert.deepEqual(saved.productImages, [{ asset_id: 'image-1' }])
  } finally {
    await f.app.close()
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep))
    await fs.rm(directory, { recursive: true, force: true })
  }
})

for (const grayEnabled of [true, false]) {
  test(`batch creation copies each quote and defers choices with grayEnabled=${grayEnabled}`, async () => {
    const state = await fixture(grayEnabled)
    try {
      const input = { recordIds: ['quote-1', 'quote-1', 'quote-2'], order: { handlerId: 'override', orderType: ['大货'], needsCadConfirmation: false, needsMold: true, sku: 'OVERRIDE' } }
      const response = await state.post('/api/production-orders/batch', input, 'batch-same-key')
      assert.equal(response.statusCode, 200)
      assert.equal(response.json().created, 2)
      assert.equal(state.orders.size, 2)
      const orders = [...state.orders.values()]
      for (const [index, order] of orders.entries()) {
        const payload = order.payload as Record<string, unknown>
        assert.equal(order.handler_union_id, null)
        assert.equal(order.order_type, null)
        assert.equal(order.workflow_status, '待指派跟单员')
        assert.equal(order.salesperson_union_id, 'on-sales')
        assert.equal(order.sync_status, grayEnabled ? 'synced' : 'pending')
        assert.deepEqual(payload.orderType, [])
        assert.equal(payload.workflowChoicesDeferred, true)
        assert.equal(payload.needsCadConfirmation, undefined)
        assert.equal(payload.needsMold, undefined)
        assert.equal(payload.sku, index === 0 ? 'FIRST-SKU' : 'SECOND-SKU')
        assert.equal(payload.style, index === 0 ? '戒指' : '耳钉')
        assert.equal(payload.material, index === 0 ? 'S925' : '14K')
        assert.equal(payload.productionRequirements, index === 0 ? '第一条生产要求' : '第二条生产要求')
        assert.match(String(payload.quoteDetails), index === 0 ? /采购成本：12/ : /采购成本：28/)
        assert.deepEqual(payload.productImages, index === 0 ? [{ asset_id: 'image-1' }] : [])
        assert.deepEqual(payload.cadImages, index === 0 ? [{ asset_id: 'cad-1', name: 'quote-cad.png' }] : [])
        const listed = productionListExtraValues(String(order.id), payload, true).cadImages as Array<{ fileToken: string }>
        assert.deepEqual(listed.map((image) => image.fileToken), index === 0 ? ['cad-1'] : [])
        assert.equal(payload.orderQuantity, null)
        assert.equal(payload.urgency, '')
      }
      const replay = await state.post('/api/production-orders/batch', { recordIds: ['quote-1', 'quote-2'] }, 'batch-same-key')
      assert.deepEqual(replay.json().results, response.json().results)
      assert.equal(state.orders.size, 2)
    } finally { await state.app.close() }
  })
}

test('batch creation keeps successful local records and returns individual eligibility and write failures', async () => {
  const state = await fixture()
  try {
    const response = await state.post('/api/production-orders/batch', { recordIds: ['quote-1', 'quote-unapproved', 'quote-other', 'quote-failed'] })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().created, 1)
    assert.equal(response.json().failed, 3)
    assert.deepEqual(response.json().results.filter((item: { ok: boolean }) => !item.ok).map((item: { error: string }) => item.error), ['production_order_quote_not_approved', 'quote_not_found', 'create_failed_for_test'])
    assert.equal(state.orders.size, 1)
    assert.equal(state.queries.some(({ sql }) => sql === 'ROLLBACK'), true)
  } finally { await state.app.close() }
})

test('batch creation validates authentication, role, and record IDs before writing', async () => {
  const state = await fixture()
  try {
    state.setAuthenticated(false)
    assert.equal((await state.post('/api/production-orders/batch', { recordIds: ['quote-1'] })).statusCode, 401)
    state.setAuthenticated(true)
    state.setRole('order_follower')
    assert.equal((await state.post('/api/production-orders/batch', { recordIds: ['quote-1'] })).statusCode, 403)
    state.setRole('sales')
    assert.equal((await state.post('/api/production-orders/batch', { recordIds: [] })).statusCode, 400)
    assert.equal(state.orders.size, 0)
  } finally { await state.app.close() }
})

for (const needsCadConfirmation of [true, false]) {
  test(`assignment API persists deferred choices and follows needsCadConfirmation=${needsCadConfirmation}`, async () => {
    const state = await fixture()
    try {
      await state.post('/api/production-orders/batch', { recordIds: ['quote-1'] })
      const order = [...state.orders.values()][0]
      const url = `/api/production-workspace/${order.id}/actions`
      const input = { action: 'confirm_order', orderType: '大货', handlerId: 'on-follower', urgency: '紧急', orderQuantity: 3 }
      const incomplete = await state.post(url, input)
      assert.equal(incomplete.statusCode, 400)
      assert.equal(incomplete.json().error, 'production_order_needs_cad_confirmation_required')
      assert.equal(order.handler_union_id, null)
      assert.equal(order.workflow_status, '待指派跟单员')
      const missingMold = await state.post(url, { ...input, needsCadConfirmation })
      assert.equal(missingMold.statusCode, 400)
      assert.equal(missingMold.json().error, 'production_order_needs_mold_required')
      assert.equal(order.workflow_status, '待指派跟单员')
      const response = await state.post(url, { ...input, needsCadConfirmation, needsMold: true })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(order.workflow_status, needsCadConfirmation ? '待提交CAD' : '待确认供应商')
      assert.equal(order.order_type, '大货')
      assert.equal(order.handler_union_id, 'on-follower')
      const payload = order.payload as Record<string, unknown>
      assert.deepEqual(payload.orderType, ['大货'])
      assert.equal(payload.needsCadConfirmation, needsCadConfirmation)
      assert.equal(payload.needsMold, true)
      assert.equal(payload.urgency, '紧急')
      assert.equal(payload.orderQuantity, 3)
      assert.equal(payload.workflowChoicesDeferred, undefined)
      assert.equal(payload.sku, 'FIRST-SKU')
      assert.equal(payload.productionRequirements, '第一条生产要求')
    } finally { await state.app.close() }
  })
}

test('compatible batch assignment forwards deferred CAD and mold choices', async () => {
  const state = await fixture()
  try {
    await state.post('/api/production-orders/batch', { recordIds: ['quote-1', 'quote-2'] })
    const response = await state.post('/api/production-workspace/batch', { ids: [...state.orders.keys()], action: 'confirm_order', orderType: '大货', handlerId: 'on-follower', needsCadConfirmation: false, needsMold: false })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().results.every((item: { ok: boolean }) => item.ok), true, response.body)
    for (const order of state.orders.values()) {
      assert.equal(order.workflow_status, '待确认供应商')
      const payload = order.payload as Record<string, unknown>
      assert.equal(payload.needsCadConfirmation, false)
      assert.equal(payload.needsMold, false)
      assert.equal(payload.workflowChoicesDeferred, undefined)
    }
  } finally { await state.app.close() }
})
