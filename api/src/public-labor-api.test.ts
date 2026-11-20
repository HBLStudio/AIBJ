import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'

const token = 'public-labor-api-test-token-0123456789'
const laborPath = '/api/public/labor-fee-confirmations/design-dev-orders'

type UploadedFile = { field: string; filename?: string; mimetype?: string; bytes?: Uint8Array }
type RequestOptions = { key?: string; authorization?: string; files?: UploadedFile[]; order?: Record<string, unknown>; orders?: unknown; extraFields?: Array<[string, string]> }

async function multipartRequest(options: RequestOptions = {}) {
  const form = new FormData()
  const order = options.order ?? {
    origin: 'design_dev', sku: 'HT-TEST-001', orderType: '样品', material: '不锈钢', style: '耳圈',
    productionRequirements: '316不锈钢，真空18K金电镀', customerName: '客户甲', businessNote: '保留镂空结构',
    supplierRemark: '供应商按图加工', orderQuantity: '2', unitPrice: '0', gramWeight: '1.2', imageFields: ['product'], cadImageFields: ['cad'],
  }
  form.append('orders', JSON.stringify(options.orders ?? [order]))
  for (const [name, value] of options.extraFields ?? []) form.append(name, value)
  for (const file of options.files ?? [
    { field: 'product', filename: 'product.png', mimetype: 'image/png', bytes: new Uint8Array(makePng(64, 64)) },
    { field: 'cad', filename: 'design.png', mimetype: 'image/png', bytes: new Uint8Array(makePng(64, 64)) },
  ]) {
    form.append(file.field, new Blob([file.bytes ?? new Uint8Array(makePng(64, 64))], { type: file.mimetype ?? 'image/png' }), file.filename ?? `${file.field}.png`)
  }
  const request = new Request('http://localhost', { method: 'POST', body: form })
  return {
    headers: {
      ...(options.authorization === undefined ? { authorization: `Bearer ${token}` } : options.authorization ? { authorization: options.authorization } : {}),
      ...(options.key === undefined ? { 'idempotency-key': 'labor-key-1' } : options.key ? { 'idempotency-key': options.key } : {}),
      'content-type': request.headers.get('content-type')!,
    },
    payload: Buffer.from(await request.arrayBuffer()),
  }
}

async function fixture(options: { roles?: string[]; policy?: boolean; active?: boolean } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-public-labor-api-'))
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const claims = new Map<string, { owner_union_id: string; request_fingerprint: string; order_ids: string[] }>()
  const records = new Map<string, { id: string; status: string; sync_status: string }>()
  const roles = options.roles ?? ['design_dev']
  const policy = options.policy ?? true
  const active = options.active ?? true
  const query = async (sql: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> => {
    queries.push({ sql, params })
    const normalized = sql.replace(/\s+/g, ' ')
    if (normalized.includes('SELECT id, name FROM users WHERE feishu_union_id = $1 AND is_active = true')) {
      return { rows: active && params[0] === 'union-jewelry-ai' ? [{ id: 'user-jewelry-ai', name: '业务员甲' }] : [] }
    }
    if (normalized.includes('SELECT id AS user_id, feishu_union_id AS union_id, name, avatar_url, gray_enabled FROM users')) {
      return active && params[0] === 'user-jewelry-ai' && params[1] === 'union-jewelry-ai'
        ? { rows: [{ user_id: 'user-jewelry-ai', union_id: 'union-jewelry-ai', name: '业务员甲', avatar_url: null, gray_enabled: true }] }
        : { rows: [] }
    }
    if (normalized.includes('SELECT DISTINCT r.code')) {
      return { rows: policy ? roles.map((code) => ({ code, workspace: 'labor' })) : [] }
    }
    if (normalized.includes('SELECT DISTINCT p.action_key')) {
      return { rows: policy ? [{ action_key: 'labor.design_dev_order.create' }] : [] }
    }
    if (normalized.includes('INSERT INTO design_dev_order_requests')) {
      const key = String(params[0])
      if (claims.has(key)) return { rows: [] }
      const claim = { owner_union_id: String(params[1]), request_fingerprint: String(params[2]), order_ids: [] as string[] }
      claims.set(key, claim)
      return { rows: [claim] }
    }
    if (normalized.includes('SELECT owner_union_id, request_fingerprint, order_ids FROM design_dev_order_requests')) {
      const claim = claims.get(String(params[0]))
      return { rows: claim ? [claim] : [] }
    }
    if (normalized.includes('UPDATE design_dev_order_requests SET order_ids')) {
      const claim = claims.get(String(params[0]))
      if (claim) claim.order_ids = params[1] as string[]
      return { rows: [] }
    }
    if (normalized.includes('SELECT id, status, sync_status FROM labor_fee_confirmations WHERE id = ANY')) {
      return { rows: (params[0] as string[]).flatMap((id) => records.has(id) ? [records.get(id)!] : []) }
    }
    if (normalized.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'production-quote-id' }] }
    if (normalized.includes('INSERT INTO labor_fee_confirmations')) {
      const record = { id: String(params[0]), status: String(params[5]), sync_status: 'synced' }
      records.set(record.id, record)
      return { rows: [{ id: record.id }] }
    }
    if (normalized.includes('SELECT id, name FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-jewelry-ai', name: '业务员甲' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const config = loadConfig({
    NODE_ENV: 'test',
    BUSINESS_DATA_DIR: directory,
    PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'jewelry-ai', token, unionId: 'union-jewelry-ai' }]),
  })
  const app = await buildApp(config, pool)
  return {
    app, queries, directory,
    cleanup: async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }) },
  }
}

test('public labor API requires a valid bound token and active user', async () => {
  const f = await fixture()
  try {
    const missing = await f.app.inject({ method: 'POST', url: laborPath })
    const invalid = await f.app.inject({ method: 'POST', url: laborPath, headers: { authorization: 'Bearer wrong' } })
    assert.equal(missing.statusCode, 401)
    assert.equal(invalid.statusCode, 401)
    assert.equal(f.queries.length, 0)
  } finally { await f.cleanup() }
})

test('public labor API refuses a token bound to an inactive user', async () => {
  const f = await fixture({ active: false })
  try {
    const response = await f.app.inject({ method: 'POST', url: laborPath, headers: { authorization: `Bearer ${token}` } })
    assert.equal(response.statusCode, 503)
    assert.equal(response.json().error, 'api_identity_unavailable')
  } finally { await f.cleanup() }
})

test('public labor API checks design-development workspace and create permission before transaction', async () => {
  const f = await fixture({ roles: ['sales'] })
  try {
    const response = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest() })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error, 'labor_api_identity_not_allowed')
    assert.equal(f.queries.some(({ sql }) => sql.trim() === 'BEGIN'), false)
  } finally { await f.cleanup() }
})

test('public labor API creates exactly one labor confirmation and returns its entity id', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest() })
    assert.equal(response.statusCode, 200, response.body)
    const body = response.json()
    assert.equal(body.app, 'jewelry-ai')
    assert.equal(body.requestId, response.headers['x-request-id'])
    assert.equal(body.created, 1)
    assert.deepEqual(body.records, [{
      entityType: 'labor_fee_confirmation', orderId: body.records[0].orderId, sku: 'HT-TEST-001', material: '不锈钢',
      status: '报价处理', syncStatus: 'synced', productImageCount: 1, cadImageCount: 1,
    }])
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_orders')), false)
    assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO quotes')), false)
  } finally { await f.cleanup() }
})

test('public labor API requires idempotency and rejects invalid order types, empty SKU, and unsupported fee fields', async () => {
  const f = await fixture()
  try {
    const missingKey = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ key: '' }) })
    const missingType = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ order: { sku: 'SKU', imageFields: ['product'] } }) })
    const emptySku = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ order: { sku: '  ', orderType: '样品', imageFields: ['product'] } }) })
    assert.equal(missingKey.statusCode, 400)
    assert.equal(missingType.statusCode, 400)
    assert.equal(emptySku.statusCode, 400)
    for (const field of ['labor_fee', 'plate_fee', 'silver_price', 'moissanite_fee']) {
      const unsupported = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ order: { sku: 'SKU', orderType: '样品', imageFields: ['product'], [field]: 3 } }) })
      assert.equal(unsupported.statusCode, 400)
      assert.equal(unsupported.json().error, 'unsupported_order_fields')
      assert.deepEqual(unsupported.json().fields, [field])
    }
    assert.equal(f.queries.some(({ sql }) => sql.trim() === 'BEGIN'), false)
  } finally { await f.cleanup() }
})

test('public labor API rejects unknown multipart fields and missing, duplicate, or unused image references', async () => {
  const f = await fixture()
  try {
    const missingFile = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ files: [{ field: 'unused' }] }) })
    const unusedFile = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ files: [
      { field: 'product' }, { field: 'cad' }, { field: 'unused' },
    ] }) })
    const duplicateFile = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ files: [
      { field: 'product' }, { field: 'product' }, { field: 'cad' },
    ] }) })
    const unknownPart = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ extraFields: [['debug', '1']] }) })
    assert.equal(missingFile.statusCode, 400)
    assert.equal(missingFile.json().error, 'labor_api_image_references_invalid')
    assert.equal(unusedFile.statusCode, 400)
    assert.equal(duplicateFile.statusCode, 400)
    assert.equal(unknownPart.statusCode, 400)
    assert.equal(f.queries.some(({ sql }) => sql.trim() === 'BEGIN'), false)
  } finally { await f.cleanup() }
})

test('public labor API rejects duplicate image references and per-order image overflow', async () => {
  const f = await fixture()
  try {
    const duplicateReference = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({
      order: { sku: 'SKU', orderType: '样品', imageFields: ['product', 'product'], cadImageFields: [] },
      files: [{ field: 'product' }],
    }) })
    const tooMany = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({
      order: { sku: 'SKU', orderType: '样品', imageFields: Array.from({ length: 11 }, (_, index) => `image-${index}`) },
      files: [],
    }) })
    const multipleOrders = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({
      orders: [
        { sku: 'SKU-1', orderType: '样品', imageFields: ['product'] },
        { sku: 'SKU-2', orderType: '样品', imageFields: ['product'] },
      ],
    }) })
    assert.equal(duplicateReference.statusCode, 400)
    assert.equal(duplicateReference.json().error, 'invalid_order_fields')
    assert.equal(tooMany.statusCode, 400)
    assert.equal(multipleOrders.statusCode, 400)
    assert.equal(multipleOrders.json().error, 'single_order_required')
    assert.equal(f.queries.some(({ sql }) => sql.trim() === 'BEGIN'), false)
  } finally { await f.cleanup() }
})

test('public labor API replays the same key and rejects content changes with that key', async () => {
  const f = await fixture()
  try {
    const original = await multipartRequest({ key: 'same-key' })
    const first = await f.app.inject({ method: 'POST', url: laborPath, ...original })
    const replay = await f.app.inject({ method: 'POST', url: laborPath, ...original })
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(replay.statusCode, 200, replay.body)
    assert.equal(replay.json().records[0].orderId, first.json().records[0].orderId)
    assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')).length, 1)

    const changed = await multipartRequest({ key: 'same-key', order: {
      origin: 'design_dev', sku: 'HT-TEST-001', orderType: '样品', material: '不锈钢', style: '耳圈',
      productionRequirements: '316不锈钢，真空18K金电镀', customerName: '客户甲', businessNote: '修改业务备注',
      supplierRemark: '供应商按图加工', orderQuantity: '2', unitPrice: '0', gramWeight: '1.2', imageFields: ['product'], cadImageFields: ['cad'],
    } })
    const conflict = await f.app.inject({ method: 'POST', url: laborPath, ...changed })
    assert.equal(conflict.statusCode, 409)
    assert.equal(conflict.json().error, 'design_dev_order_idempotency_key_reused')

    const changedBytes = Uint8Array.from(makePng(64, 64))
    changedBytes[20] ^= 1
    const byteConflict = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ key: 'same-key', files: [
      { field: 'product', bytes: changedBytes }, { field: 'cad' },
    ] }) })
    const metadataConflict = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ key: 'same-key', files: [
      { field: 'product', filename: 'renamed-product.png' }, { field: 'cad' },
    ] }) })
    assert.equal(byteConflict.statusCode, 409)
    assert.equal(metadataConflict.statusCode, 409)
    assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')).length, 1)
  } finally { await f.cleanup() }
})

test('public labor API rejects files with non-image MIME types', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({ files: [
      { field: 'product', mimetype: 'application/pdf' },
    ] }) })
    assert.equal(response.statusCode, 415)
    assert.equal(response.json().error, 'image_type_invalid')
    assert.equal(f.queries.some(({ sql }) => sql.trim() === 'BEGIN'), false)
  } finally { await f.cleanup() }
})

test('public labor API rejects an image larger than 16 MiB', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({ method: 'POST', url: laborPath, ...await multipartRequest({
      order: { sku: 'SKU', orderType: '样品', imageFields: ['product'], cadImageFields: [] },
      files: [{ field: 'product', bytes: new Uint8Array(16 * 1024 * 1024 + 1) }],
    }) })
    assert.equal(response.statusCode, 413)
    assert.equal(response.json().error, 'image_too_large')
    assert.equal(f.queries.some(({ sql }) => sql.trim() === 'BEGIN'), false)
  } finally { await f.cleanup() }
})
