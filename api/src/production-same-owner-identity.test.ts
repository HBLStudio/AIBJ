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
import { makePng } from '../../shared/test-image-bytes.js'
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
    final_confirmation_from_cad: false,
    feishu_record_id: null, create_method: 'manual', cad_result: null, order_type: '大货',
    sku: 'BUSINESS', business_sku: 'BUSINESS', follower_sku: 'FOLLOWER', follower_sku_present: true, contract_status: null,
    created_at: '2026-11-01T00:00:00Z', product_images: [], row_height: null,
    payload: { designSourceSync: false, sku: 'BUSINESS', productionRequirements: '业务要求', cadImages: [] as unknown[], followerSku: 'FOLLOWER', followerRequirements: '跟单要求', supplier: '供应商', needsCadConfirmation: true,
      orderQuantity: 10, needsMold: false, remark: '原业务备注', finalConfirmationImages: [] as unknown[] },
  }
  let failSave = false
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
    if (sql.includes('AS "todo"')) return { rows: [{ view: 'todo', count: '1' }] }
    if (sql.includes('SELECT COUNT(*)::text AS all_count')) return { rows: [{ all_count: '1' }] }
    if (sql.includes('FROM production_orders po')) return { rows: [{ ...row, list_payload: { ...row.payload, finalConfirmationFromCad: row.final_confirmation_from_cad } }] }
    if (sql.startsWith('UPDATE production_orders SET')) {
      if (failSave) throw new Error('simulated_save_failure')
      if (values[1] && typeof values[1] === 'object') Object.assign(row.payload, values[1])
    }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    if (sql.startsWith('SELECT id, name FROM users')) return { rows: [{ id: 'quoter-id', name: '报价员' }] }
    if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { 供应商名称: '供应商' } }, purchaser_union_id: 'purchaser', purchaser_name: '采购员' }] }
    if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'local-quote' }] }
    if (sql.includes('SELECT payload, supplier_name, purchaser_union_id FROM production_quotes')) {
      return { rows: [{ payload: { fields: {} }, supplier_name: '供应商', purchaser_union_id: 'purchaser' }] }
    }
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
  return { app, pool, row, queries, request, fail: (value: boolean) => { failSave = value } }
}

test('existing design orders read CAD in list and detail and confirm supplier without uploading again', async t => {
  const f = await fixture(t, 'sales')
  f.row.final_confirmation_from_cad = true
  f.row.payload.cadImages = [{ asset_id: 'cad-existing', name: 'CAD原图.png', content_type: 'image/png' }]
  f.row.payload.finalConfirmationImages = [{ asset_id: 'wrong-final', name: '旧确认图.png' }]
  const detail = (await f.request('/' + id)).json()
  const list = (await f.request()).json().records[0]
  for (const record of [detail, list]) {
    assert.equal(record.finalConfirmationFromCad, true)
    assert.deepEqual(record.finalConfirmationImages.map((image: { fileToken: string }) => image.fileToken), ['cad-existing'])
    assert.equal(record.designSourceSync, false, 'does not silently lock historical SKU and requirements')
  }
  assert.deepEqual(f.row.payload.finalConfirmationImages, [{ asset_id: 'wrong-final', name: '旧确认图.png' }], 'reads never backfill history')
  const result = await f.request('/' + id + '/actions', 'POST', { action: 'confirm_supplier', supplier: '供应商', quoterUnionId: 'quoter', needLaborConfirmation: true })
  assert.equal(result.statusCode, 200, result.body)
  assert.deepEqual(f.row.payload.finalConfirmationImages, f.row.payload.cadImages)
  const labor = f.queries.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))
  assert.ok(labor)
  assert.equal(f.row.payload.followerSku, 'FOLLOWER')
  assert.ok(!f.queries.some(({ sql }) => sql.includes('INSERT INTO file_assets')))
})

test('existing design final images reject independent edits and empty CAD never falls back to saved final images', async t => {
  const f = await fixture(t, 'sales')
  f.row.final_confirmation_from_cad = true
  f.row.payload.finalConfirmationImages = [{ asset_id: 'old-final', name: '旧图.png', content_type: 'image/png' }]
  const rejected = await f.request('/' + id, 'PATCH', { removeAttachments: [{ slot: 'finalConfirmationImages', fileToken: 'old-final' }] })
  assert.equal(rejected.statusCode, 409, rejected.body)
  assert.equal(rejected.json().error, 'production_order_final_confirmation_from_cad_readonly')
  const detail = (await f.request('/' + id)).json()
  assert.deepEqual(detail.finalConfirmationImages, [])
  const result = await f.request('/' + id + '/actions', 'POST', { action: 'confirm_supplier', supplier: '供应商', quoterUnionId: 'quoter', needLaborConfirmation: true })
  assert.equal(result.statusCode, 400, result.body)
  assert.ok(!f.queries.some(({ sql }) => sql.includes('INSERT INTO production_quotes') || sql.startsWith('UPDATE production_orders SET')))
})

for (const role of ['sales', 'order_follower']) test(`${role}: design sync saves sources and all three targets through changes and clearing`, async t => {
  const f = await fixture(t, role)
  f.row.payload.designSourceSync = true
  f.row.payload.cadImages = [{ asset_id: 'cad-old', name: 'CAD.png', content_type: 'image/png' }]
  f.row.payload.finalConfirmationImages = structuredClone(f.row.payload.cadImages)
  for (const workflow of ['待确认供应商', '工费确认中', '已完成', '已作废']) {
    f.row.workflow_status = workflow
    const response = await f.request('/' + id, 'PATCH', { sku: '0', productionRequirements: '同步要求\n第二行' })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(f.row.payload.followerSku, '0')
    assert.equal(f.row.payload.followerRequirements, '同步要求\n第二行')
    assert.deepEqual(f.row.payload.finalConfirmationImages, f.row.payload.cadImages)
    assert.equal(f.row.workflow_status, workflow)
  }
  const cleared = await f.request('/' + id, 'PATCH', { sku: '', productionRequirements: '', removeAttachments: [{ slot: 'cadImages', fileToken: 'cad-old' }] })
  assert.equal(cleared.statusCode, 200, cleared.body)
  assert.equal(f.row.payload.followerSku, '')
  assert.equal(f.row.payload.followerRequirements, '')
  assert.deepEqual(f.row.payload.finalConfirmationImages, [])
  assert.equal((await f.request('/' + id)).json().designSourceSync, true)
  assert.equal((await f.request()).json().records[0].designSourceSync, true)
})

test('design synced targets reject text, upload, deletion and attachment mode even with owner permissions', async t => {
  const f = await fixture(t, 'sales')
  f.row.payload.designSourceSync = true
  for (const input of [{ followerSku: '夹带', sku: '拒绝整单' }, { followerRequirements: '' },
    { removeAttachments: [{ slot: 'finalConfirmationImages', fileToken: 'old' }] },
    { attachmentModes: { finalConfirmationImages: 'replace' }, expectedAttachments: { finalConfirmationImages: [] }, attachmentMutationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }]) {
    const result = await f.request('/' + id, 'PATCH', input)
    assert.equal(result.statusCode, 409, result.body)
    assert.equal(result.json().error, 'production_order_synced_fields_readonly')
  }
  const boundary = 'sync-target'
  const response = await f.app.inject({ method: 'PATCH', url: '/api/production-workspace/' + id, headers: { cookie: 'test_session=test', 'content-type': 'multipart/form-data; boundary=' + boundary }, payload: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{}\r\n--${boundary}\r\nContent-Disposition: form-data; name="finalConfirmationImages"; filename="final.png"\r\nContent-Type: image/png\r\n\r\nbytes\r\n--${boundary}--\r\n`) })
  assert.equal(response.statusCode, 409, response.body)
  assert.ok(!f.queries.some(({ sql }) => sql.includes('INSERT INTO file_assets') || sql.startsWith('UPDATE production_orders SET')))
})

test('design sync failure retains saved data, retry succeeds, reassignment releases target locks', async t => {
  const f = await fixture(t, 'order_follower')
  f.row.payload.designSourceSync = true
  const before = structuredClone(f.row.payload)
  f.fail(true)
  const failed = await f.request('/' + id, 'PATCH', { sku: '新业务', productionRequirements: '新要求' })
  assert.equal(failed.statusCode, 500)
  assert.deepEqual(f.row.payload, before)
  f.fail(false)
  assert.equal((await f.request('/' + id, 'PATCH', { sku: '新业务', productionRequirements: '新要求' })).statusCode, 200)
  assert.equal(f.row.payload.followerSku, '新业务')
  f.row.salesperson_union_id = 'other'
  f.row.workflow_status = '待确认供应商'
  assert.equal((await f.request('/' + id)).json().designSourceSync, false)
  const separate = await f.request('/' + id, 'PATCH', { followerSku: '独立维护' })
  assert.equal(separate.statusCode, 200, separate.body)
  assert.equal(f.row.payload.followerSku, '独立维护')
})

test('design CAD replacement and append synchronize original assets, readable bytes and explicit clearing', async t => {
  const f = await fixture(t, 'sales')
  f.row.payload.designSourceSync = true
  f.row.payload.cadImages = [{ asset_id: 'old', name: '旧图.png', content_type: 'image/png' }]
  const originals = [makePng(8, 8, [20, 40, 60]), makePng(9, 8, [40, 60, 80]), makePng(10, 8, [60, 80, 100])]
  const upload = (input: Record<string, unknown>, contents: Buffer[]) => {
    const boundary = 'cad-sync-boundary'
    const files = contents.flatMap((content, index) => [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="cadImages"; filename="CAD-${index}.png"\r\nContent-Type: image/png\r\n\r\n`),
      content, Buffer.from('\r\n'),
    ])
    return f.app.inject({ method: 'PATCH', url: '/api/production-workspace/' + id,
      headers: { cookie: 'test_session=test', 'content-type': 'multipart/form-data; boundary=' + boundary },
      payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(input)}\r\n`),
        ...files, Buffer.from(`--${boundary}--\r\n`)]) })
  }
  const replaced = await upload({}, originals.slice(0, 2))
  assert.equal(replaced.statusCode, 200, replaced.body)
  assert.equal(f.row.payload.cadImages.length, 2)
  assert.deepEqual(f.row.payload.finalConfirmationImages, f.row.payload.cadImages)
  for (const [index, image] of f.row.payload.finalConfirmationImages.entries()) {
    const response = await f.request('/' + id + '/images/' + (image as { asset_id: string }).asset_id)
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['content-type'], 'image/png')
    assert.deepEqual(response.rawPayload, originals[index])
  }
  const imageIds = f.row.payload.cadImages.map(image => (image as { asset_id: string }).asset_id)
  const appended = await upload({ attachmentModes: { cadImages: 'append' }, expectedAttachments: { cadImages: imageIds },
    attachmentMutationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }, [originals[2]])
  assert.equal(appended.statusCode, 200, appended.body)
  assert.equal(f.row.payload.cadImages.length, 3)
  assert.deepEqual(f.row.payload.finalConfirmationImages, f.row.payload.cadImages)
  const ids = f.row.payload.cadImages.map(image => (image as { asset_id: string }).asset_id)
  const cleared = await f.request('/' + id, 'PATCH', { attachmentModes: { cadImages: 'replace' },
    expectedAttachments: { cadImages: ids }, attachmentMutationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' })
  assert.equal(cleared.statusCode, 200, cleared.body)
  assert.deepEqual(f.row.payload.finalConfirmationImages, [])
  const detail = (await f.request('/' + id)).json()
  assert.deepEqual(detail.cadImages, [])
  assert.deepEqual(detail.finalConfirmationImages, [])
  assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO file_assets')).length, 3, 'targets reuse originals without creating duplicate assets')
})

test('design source sync still honors closed source permissions', async t => {
  const f = await fixture(t, 'sales', 'production.order.edit_sales')
  f.row.payload.designSourceSync = true
  const before = structuredClone(f.row.payload)
  const response = await f.request('/' + id, 'PATCH', { sku: '无权修改' })
  assert.ok([403, 409].includes(response.statusCode), response.body)
  assert.deepEqual(f.row.payload, before)
  assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders SET')))
})

test('design synchronized supplier confirmation still requires text and CAD sources before creating labor', async t => {
  const f = await fixture(t, 'sales')
  f.row.payload.designSourceSync = true
  const input = { action: 'confirm_supplier', supplier: '供应商', quoterUnionId: 'quoter', needLaborConfirmation: true }
  const missingImage = await f.request('/' + id + '/actions', 'POST', input)
  assert.equal(missingImage.statusCode, 400, missingImage.body)
  assert.equal(missingImage.json().error, 'production_order_final_confirmation_cad_required')
  await f.request('/' + id, 'PATCH', { sku: '', productionRequirements: '' })
  const missingText = await f.request('/' + id + '/actions', 'POST', input)
  assert.equal(missingText.statusCode, 400, missingText.body)
  assert.ok(!f.queries.some(({ sql }) => sql.includes('INSERT INTO production_quotes')))
  f.row.payload.cadImages = [{ asset_id: 'cad-original', name: 'CAD.png', content_type: 'image/png' }]
  assert.equal((await f.request('/' + id, 'PATCH', { sku: '0', productionRequirements: '要求' })).statusCode, 200)
  const success = await f.request('/' + id + '/actions', 'POST', input)
  assert.equal(success.statusCode, 200, success.body)
  assert.deepEqual(f.row.payload.finalConfirmationImages, f.row.payload.cadImages)
  assert.ok(f.queries.some(({ sql }) => sql.includes('INSERT INTO production_quotes')))
})

for (const role of ['sales', 'order_follower']) {
  test(`${role}: list and detail expose both responsibilities only on the actors same-person record`, async t => {
    const f = await fixture(t, role)
    const list = (await f.request()).json()
    assert.equal(list.records[0].followerSku, 'FOLLOWER')
    assert.equal(list.records[0].followerSkuHidden, false)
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
      assert.equal(other.followerSkuHidden, true)
      assert.equal(other.supplier, undefined)
      assert.ok(!other.actions.includes('confirm_supplier'))
    }
  })

  test(`${role}: saved final image is uploadable and readable; failure and changed ownership never allow a forbidden save`, async t => {
    const f = await fixture(t, role)
    const boundary = 'same-owner-boundary'
    const original = makePng(8, 8)
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{"followerSku":"NEW","remark":"新备注"}\r\n--${boundary}\r\nContent-Disposition: form-data; name="finalConfirmationImages"; filename="final.png"\r\nContent-Type: image/png\r\n\r\n`),
      original, Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const response = await f.app.inject({ method: 'PATCH', url: '/api/production-workspace/' + id, headers: { cookie: 'test_session=test', 'content-type': 'multipart/form-data; boundary=' + boundary }, payload })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(f.row.payload.followerSku, 'NEW')
    assert.equal(f.row.payload.remark, '新备注')
    assert.equal(f.row.payload.finalConfirmationImages.length, 1)
    const assetId = (f.row.payload.finalConfirmationImages[0] as { asset_id: string }).asset_id
    const read = await f.request('/' + id + '/images/' + assetId)
    assert.equal(read.statusCode, 200)
    assert.equal(read.headers['content-type'], 'image/png')
    assert.deepEqual(read.rawPayload, original)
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
