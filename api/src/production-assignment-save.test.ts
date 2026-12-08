import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'

async function fixture(options: { role?: string; owner?: string; handler?: string; status?: string; missingRate?: boolean; failSave?: boolean; authenticated?: boolean; fileSize?: number; savedCad?: boolean } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-assignment-save-'))
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const role = options.role || 'sales'
  const original = { id: 'order-1', feishu_record_id: 'rec-order-1', create_method: 'quote_system', workflow_status: options.status || '待指派跟单员',
    salesperson_union_id: options.owner || 'on-sales', handler_union_id: options.handler || 'on-sales', created_at: '2026-10-01T08:00:00Z',
    payload: { origin: 'test', sku: 'QUOTE-SKU', style: '戒指', material: 'S925', quoteDetails: '报价明细', ...(options.savedCad ? { cadImages: [{ file_token: 'old-cad', name: 'old-cad.png' }] } : {}), fields: { 产品图片: [{ file_token: 'old-product' }], 客户logo: [{ file_token: 'old-logo' }], 镭射DXF文件: [{ file_token: 'old-dxf' }] } }, sku: 'QUOTE-SKU' }
  const query = async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'on-sales', user_id: 'sales-id', gray_enabled: true }] }
    if (sql.includes('SELECT DISTINCT r.code')) {
      const allowed = params[2] === 'workspace.access' || params[2] === (role === 'sales' ? 'production.order.edit_sales' : 'production.order.edit_follower')
      return { rows: allowed ? [{ code: role }] : [] }
    }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [original] }
    if (sql.includes('SELECT rate_to_rmb::text')) return { rows: options.missingRate ? [] : [{ rate_to_rmb: '7.2' }] }
    if (sql.startsWith('UPDATE production_orders') && options.failSave) throw new Error('save_database_unavailable')
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as never
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart, { limits: { files: 30, fileSize: options.fileSize || 16 * 1024 * 1024 } })
  await registerProductionOrderSaveRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: directory }), pool)
  const save = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: '/api/production-workspace/order-1', headers: { cookie: 'test_session=test' }, payload })
  const upload = (payload: Record<string, unknown>, files: Array<{ slot: string; name: string; type: string; bytes?: string }>) => {
    const boundary = 'assignment-save-boundary'
    const body = [`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(payload)}\r\n`, ...files.map((file) => `--${boundary}\r\nContent-Disposition: form-data; name="${file.slot}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n${file.bytes || 'bytes'}\r\n`), `--${boundary}--\r\n`].join('')
    return app.inject({ method: 'PATCH', url: '/api/production-workspace/order-1', headers: { cookie: 'test_session=test', 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.from(body) })
  }
  return { directory, queries, save, upload, cleanup: async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }) } }
}
const attachments = [{ slot: 'customerLogos', name: 'logo.png', type: 'image/png' }, { slot: 'dxfFiles', name: 'drawing.DXF', type: 'application/octet-stream' }, { slot: 'productImages', name: 'product.png', type: 'image/png' }]

test('selected follower cannot save fields or upload attachments on an unsubmitted assignment', async (t) => {
  const f = await fixture({ role: 'order_follower', owner: 'other-sales' })
  t.after(f.cleanup)
  for (const response of [
    await f.save({ followerSku: 'cannot-write' }),
    await f.upload({}, [{ slot: 'cadImages', name: 'cad.png', type: 'image/png' }]),
  ]) {
    assert.equal(response.statusCode, 404, response.body)
    assert.equal(response.json().error, 'production_order_not_found')
  }
  assert.equal(f.queries.some(({ sql }) => /^(UPDATE|INSERT INTO|DELETE FROM)/.test(sql)), false)
  assert.equal((await fs.readdir(f.directory)).length, 0)
})

for (const status of ['待提交CAD', '待确认CAD', '待确认供应商']) {
  test('assigned follower saves SKU, requirements and replacement CAD before labor at ' + status, async (t) => {
    const f = await fixture({ role: 'order_follower', owner: 'other-sales', status, savedCad: true })
    t.after(f.cleanup)
    const response = await f.upload({ followerSku: '00012-FOLLOW', followerRequirements: '新生产要求' }, [{ slot: 'cadImages', name: 'new-cad.png', type: 'image/png' }])
    assert.equal(response.statusCode, 200, response.body)
    const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
    const saved = update.params[1] as Record<string, unknown>
    assert.equal(saved.followerSku, '00012-FOLLOW')
    assert.equal(saved.followerRequirements, '新生产要求')
    assert.equal((saved.cadImages as unknown[]).length, 1)
    assert.equal((saved.cadImages as Array<{ name: string }>)[0].name, 'new-cad.png')
    assert.doesNotMatch(update.sql, /\b(workflow_status|cad_result)\s*=/)
    assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
  })
  test('assigned follower can delete CAD before labor at ' + status, async (t) => {
    const f = await fixture({ role: 'order_follower', owner: 'other-sales', status, savedCad: true })
    t.after(f.cleanup)
    const response = await f.save({ removeAttachments: [{ slot: 'cadImages', fileToken: 'old-cad' }] })
    assert.equal(response.statusCode, 200, response.body)
    const saved = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.params[1] as Record<string, unknown>
    assert.deepEqual(saved.cadImages, [])
    assert.deepEqual((saved.fields as Record<string, unknown>).CAD图, [])
  })
}

for (const status of ['工费确认中', '待合同下单', '待确认作废', '已完成', '已作废']) {
  test('submitted or closed production rejects follower fields and CAD at ' + status, async (t) => {
    const f = await fixture({ role: 'order_follower', owner: 'other-sales', status })
    t.after(f.cleanup)
    for (const response of [await f.save({ followerSku: 'blocked' }), await f.upload({}, [{ slot: 'cadImages', name: 'blocked.png', type: 'image/png' }])]) assert.equal(response.statusCode, 409, response.body)
    assert.equal(f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql.includes('INSERT INTO file_assets')), false)
    assert.equal((await fs.readdir(f.directory)).length, 0)
  })
}

test('assignment save commits all business fields and attachments with Feishu outbox', async () => {
  const f = await fixture()
  try {
    const response = await f.upload({ mabangOrder: 'MB-1', expectedQuantity: '100', salePrice: '12.5', saleCurrency: 'USD', customerVersionFee: '0', remark: '备注', quoteDetails: '核对报价' }, attachments)
    assert.equal(response.statusCode, 200, response.body)
    const saved = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.params[1] as Record<string, unknown>
    assert.equal(saved.mabangOrder, 'MB-1'); assert.equal(saved.expectedQuantity, 100); assert.equal(saved.salePriceRmb, 90); assert.equal(saved.customerVersionFee, 0); assert.equal(saved.remark, '备注')
    assert.equal(saved.sku, 'QUOTE-SKU'); assert.equal(saved.style, '戒指'); assert.equal(saved.quoteDetails, '核对报价')
    const audit = f.queries.find(({ sql }) => sql.includes('production_order.fields.save'))!
    const before = audit.params[3] as Record<string, unknown>
    const after = audit.params[4] as Record<string, unknown>
    assert.equal(before.quoteDetails, '报价明细')
    assert.equal(after.quoteDetails, '核对报价')
    const afterBusiness = { ...after }
    delete afterBusiness._changeList
    assert.ok(Array.isArray(after._changeList) && after._changeList.length > 0)
    assert.deepEqual(afterBusiness, saved)
    assert.equal(before.sku, 'QUOTE-SKU')
    for (const slot of ['productImages', 'customerLogos', 'dxfFiles']) { const list = saved[slot] as Array<Record<string, unknown>>; assert.equal(list.length, 2); assert.ok(list[0].file_token); assert.ok(list[1].asset_id) }
    const fields = (f.queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))!.params[1] as { fields: Record<string, unknown> }).fields
    assert.deepEqual(fields.客户logo, saved.customerLogos); assert.deepEqual(fields.镭射DXF文件, saved.dxfFiles); assert.equal(fields['售价（RMB）'], 90)
    assert.deepEqual(fields.产品图片, saved.productImages); assert.equal(fields.报价格明细, '核对报价')
    assert.equal((await fs.readdir(path.join(f.directory, 'production-order-assets', 'order-1'))).length, 3)
    assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
  } finally { await f.cleanup() }
})

test('inline attachment removal saves locally and synchronizes the remaining Feishu attachments', async () => {
  const f = await fixture()
  try {
    const response = await f.save({ removeAttachments: [{ slot: 'customerLogos', fileToken: 'old-logo' }] })
    assert.equal(response.statusCode, 200, response.body)
    const saved = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.params[1] as Record<string, unknown>
    assert.deepEqual(saved.customerLogos, [])
    const savedFields = saved.fields as Record<string, unknown>
    assert.deepEqual(savedFields.客户logo, [])
    const syncFields = (f.queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))!.params[1] as { fields: Record<string, unknown> }).fields
    assert.deepEqual(syncFields.客户logo, [])
    const audit = f.queries.find(({ sql }) => sql.includes('production_order.fields.save'))!
    assert.deepEqual(((audit.params[3] as Record<string, unknown>).fields as Record<string, unknown>).客户logo, [{ file_token: 'old-logo' }])
    assert.deepEqual((audit.params[4] as Record<string, unknown>).customerLogos, [])
    assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
  } finally { await f.cleanup() }
})

test('inline attachment removal rejects stale tokens and unauthorized slots', async () => {
  for (const [options, payload, expected] of [
    [{}, { removeAttachments: [{ slot: 'customerLogos', fileToken: 'stale-token' }] }, 409],
    [{ role: 'order_follower' }, { removeAttachments: [{ slot: 'customerLogos', fileToken: 'old-logo' }] }, 403],
    [{ status: '待提交CAD', handler: 'another-follower' }, { removeAttachments: [{ slot: 'customerLogos', fileToken: 'old-logo' }] }, 409],
  ] as const) {
    const f = await fixture(options)
    try {
      const result = await f.save(payload)
      assert.equal(result.statusCode, expected, result.body)
      assert.equal(f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
    } finally { await f.cleanup() }
  }
})

for (const [options, status] of [[{ role: 'order_follower' }, 403], [{ owner: 'on-other' }, 404], [{ status: '待提交CAD', handler: 'another-follower' }, 409], [{ authenticated: false }, 401]] as const) {
  test(`assignment supplements respect permission and stage ${JSON.stringify(options)}`, async () => {
    const f = await fixture(options)
    try { const result = await f.save({ remark: '不可越权' }); assert.equal(result.statusCode, status, result.body); assert.equal(f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false) } finally { await f.cleanup() }
  })
}

test('assignment DXF attachments accept arbitrary extensions and MIME types and preserve file metadata', async () => {
  const f = await fixture()
  try {
    const files = [
      { slot: 'dxfFiles', name: 'drawing.pdf', type: 'application/pdf' },
      { slot: 'dxfFiles', name: 'logo.ai', type: 'application/postscript' },
      { slot: 'dxfFiles', name: 'archive.zip', type: 'application/zip' },
      { slot: 'dxfFiles', name: 'drawing.txt', type: 'application/dxf' },
      { slot: 'dxfFiles', name: 'README', type: 'application/octet-stream' },
    ]
    const response = await f.upload({}, files)
    assert.equal(response.statusCode, 200, response.body)
    const saved = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.params[1] as Record<string, unknown>
    const added = (saved.dxfFiles as Array<Record<string, unknown>>).slice(1)
    assert.deepEqual(added.map(({ name, content_type }) => ({ name, type: content_type })), files.map(({ name, type }) => ({ name, type })))
    assert.equal((await fs.readdir(path.join(f.directory, 'production-order-assets', 'order-1'))).length, files.length)
    const fields = (f.queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))!.params[1] as { fields: Record<string, unknown> }).fields
    assert.deepEqual(fields.镭射DXF文件, saved.dxfFiles)
  } finally { await f.cleanup() }
})

test('invalid numbers currency file types and attachment count never write data', async () => {
  const f = await fixture()
  try {
    for (const payload of [{ expectedQuantity: '-1' }, { salePrice: 'NaN' }, { customerVersionFee: '-2' }, { saleCurrency: 'XXX' }]) assert.equal((await f.save(payload)).statusCode, 400)
    for (const file of [{ slot: 'productImages', name: 'product.pdf', type: 'application/pdf' }, { slot: 'customerLogos', name: 'logo.pdf', type: 'application/pdf' }]) assert.equal((await f.upload({}, [file])).statusCode, 415)
    for (const slot of ['productImages', 'customerLogos', 'dxfFiles']) assert.equal((await f.upload({}, Array.from({ length: 10 }, () => ({ slot, name: slot === 'dxfFiles' ? 'many.pdf' : 'many.png', type: slot === 'dxfFiles' ? 'application/pdf' : 'image/png' })))).statusCode, 413)
    assert.equal(f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
  } finally { await f.cleanup() }
})

test('missing exchange rates and database failures roll back without orphan assets', async () => {
  for (const options of [{ missingRate: true }, { failSave: true }]) {
    const f = await fixture(options)
    try {
      const result = await f.upload({ salePrice: '10', saleCurrency: 'USD' }, attachments)
      assert.equal(result.statusCode, 'missingRate' in options ? 400 : 500)
      assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
      assert.equal(f.queries.some(({ sql }) => sql === 'COMMIT'), false)
      const files = await fs.readdir(path.join(f.directory, 'production-order-assets', 'order-1')).catch(() => [])
      assert.equal(files.length, 0)
    } finally { await f.cleanup() }
  }
})

test('attachments above the old size limit save while locked-stage uploads remain rejected', async () => {
  for (const [options, bytes, status] of [[{}, 'x'.repeat(16 * 1024 * 1024 + 1), 200], [{ status: '待提交CAD', handler: 'another-follower' }, 'bytes', 409]] as const) {
    const f = await fixture(options)
    try { assert.equal((await f.upload({}, [{ slot: 'dxfFiles', name: 'drawing.pdf', type: 'application/pdf', bytes }])).statusCode, status) } finally { await f.cleanup() }
  }
})

test('DXF and product images can be saved together above the previous 16MB combined limit', async () => {
  const f = await fixture()
  try {
    const bytes = 'x'.repeat(8 * 1024 * 1024 + 1)
    const response = await f.upload({}, [
      { slot: 'productImages', name: 'product.png', type: 'image/png', bytes },
      { slot: 'dxfFiles', name: 'drawing.pdf', type: 'application/pdf', bytes },
    ])
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')), true)
  } finally { await f.cleanup() }
})
