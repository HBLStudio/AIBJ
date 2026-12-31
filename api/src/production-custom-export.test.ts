import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import ExcelJS from 'exceljs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { parseProductionCustomExportBody, registerProductionCustomExportRoutes } from './production-custom-export.js'
import { buildApp } from './app.js'
import { feishuMediaCache, FEISHU_MEDIA_CACHE_DIR } from './feishu-media-cache.js'

const preference = '/api/production-workspace/custom-export/preference'
const endpoint = '/api/production-workspace/custom-export'
const fields = ['remark', 'sku']

async function fixture(options: { unionId?: string; role?: string; authenticated?: boolean; store?: Map<string, unknown>; rows?: Record<string, unknown>[]; broken?: boolean; fullApp?: boolean; dataDir?: string; assets?: Map<string, { storage_path: string; content_type: string; original_name: string }> } = {}) {
  const unionId = options.unionId ?? 'sales-union'
  const store = options.store ?? new Map<string, unknown>()
  const queries: string[] = []
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    const query = sql.replace(/\s+/g, ' ').trim()
    queries.push(query)
    if (query.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: unionId, user_id: 'local-user', name: '测试用户', acting_as_role: null }] }
    if (query.startsWith('SELECT DISTINCT r.code')) return { rows: [{ code: options.role ?? 'sales' }] }
    if (query.includes('production_custom_export_preferences')) {
      if (options.broken) throw new Error('database offline')
      if (query.startsWith('INSERT')) store.set(values[0] as string, JSON.parse(values[1] as string))
      return { rows: store.has(values[0] as string) ? [{ fields: store.get(values[0] as string) }] : [] }
    }
    if (query.includes('FROM production_orders po')) return { rows: options.rows ?? [] }
    if (query.includes('FROM file_assets')) return { rows: options.assets?.has(String(values[0])) ? [options.assets.get(String(values[0]))] : [] }
    return { rows: [] }
  } } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', ...(options.dataDir ? { BUSINESS_DATA_DIR: options.dataDir } : {}) })
  const app = options.fullApp ? await buildApp(config, pool) : Fastify()
  if (!options.fullApp) {
    await app.register(cookie)
    await registerProductionCustomExportRoutes(app, config, pool)
  }
  const request = (method: 'GET' | 'PUT' | 'POST', url: string, body?: unknown) => app.inject({ method, url, payload: body, headers: { cookie: 'test_session=' + 'test' } })
  return { app, request, store, queries }
}

function row(id: string, businessId: string) {
  return { id, business_id: businessId, sku: 'SKU-' + id, business_sku: 'SKU-' + id, create_method: 'manual', workflow_status: '待指派跟单员', created_at: '2026-11-02T00:00:00.000Z', list_payload: {} }
}

test('export offers product media and last update time, writes Beijing seconds and preserves missing updates', async (t) => {
  const f = await fixture({ rows: [
    { ...row('a', 'SC-A'), updated_at: '2026-11-11T06:07:08.000Z', list_payload: { sampleImages: [{ file_token: 'video', name: '产品视频.mp4', contentType: 'video/mp4' }] } },
    row('b', 'SC-B'),
  ] })
  t.after(() => f.app.close())
  const available = (await f.request('GET', preference)).json().available as Array<{ id: string; label: string }>
  assert.equal(available.find(({ id }) => id === 'sampleImages')?.label, '产品影像')
  assert.equal(available.find(({ id }) => id === 'updatedAt')?.label, '更新时间')
  const response = await f.request('POST', endpoint, { recordIds: ['a', 'b'], fields: ['sampleImages', 'updatedAt', 'createdAt'] })
  assert.equal(response.statusCode, 200)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload as never)
  const sheet = workbook.getWorksheet('生产单')!
  assert.deepEqual((sheet.getRow(1).values as unknown[]).slice(1), ['产品影像', '更新时间', '创建时间'])
  assert.equal(sheet.getCell('A2').value, '产品视频.mp4')
  assert.equal(sheet.getCell('B2').value, '2026-11-11 14:07:08')
  assert.equal(sheet.getCell('B3').value, null)
  assert.equal(sheet.getCell('C3').value, '2026-11-02 08:00:00')
  assert.ok(f.queries.some((sql) => sql.includes('po.updated_at::text AS updated_at')))
})

test('the application exposes custom export separately from a production order id', async (t) => {
  const f = await fixture({ fullApp: true })
  t.after(() => f.app.close())
  const response = await f.request('GET', preference)
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().fields, null)
  assert.equal((await f.request('PUT', preference, { fields })).statusCode, 200)
  assert.deepEqual((await f.request('GET', preference)).json().fields, fields)
})

test('the custom export offers timeliness columns and Excel preserves numeric zero and blank pending work', async (t) => {
  const events = [
    { action: 'production_order.confirm_supplier', createdAt: '2026-12-23T15:59:00Z', skipsLabor: false },
    { action: 'contract.export', createdAt: '2026-12-23T16:01:00Z', beforeStatus: '未下发', afterStatus: '已下发' },
  ]
  const pushed_at = '2026-12-23T10:00:00Z'
  const f = await fixture({ rows: [
    { ...row('a', 'SC-A'), pushed_at, timeliness_events: events },
    { ...row('b', 'SC-B'), pushed_at, timeliness_events: [...events, { action: 'labor.update_labor', createdAt: '2026-12-24T01:00:00Z' }] },
  ] })
  t.after(() => f.app.close())
  const available = (await f.request('GET', preference)).json().available
  const timingFields = ['pushedAt', 'supplierConfirmationDays', 'cadDrawingDays', 'laborConfirmationDays', 'procurementOrderedAt', 'supplierProductionDays', 'fullProcessDays']
  assert(timingFields.every((id) => available.some((field: { id: string }) => field.id === id)))
  const response = await f.request('POST', endpoint, { recordIds: ['a', 'b'], fields: timingFields })
  assert.equal(response.statusCode, 200)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload)
  const sheet = workbook.getWorksheet('生产单')!
  assert.deepEqual((sheet.getRow(1).values as unknown[]).slice(1), ['业务指派跟单时间', '业务指派-确认供应商（天）', 'CAD出图时效（天）',
    '确认工费时效（天）', '采购下单时间', '供应商生产时间（天）', '全流程时效（天）'])
  assert.deepEqual(timingFields.map((_, index) => sheet.getCell(2, index + 1).value), ['2026-12-23 18:00:00', 0, null, 1, '2026-12-24 00:01:00', null, null])
  assert.deepEqual(timingFields.map((_, index) => sheet.getCell(3, index + 1).value), ['2026-12-23 18:00:00', 0, null, null, null, null, null])
})

test('preferences belong to the signed-in account and production workspace roles may use custom export', async (t) => {
  const store = new Map<string, unknown>()
  const owner = await fixture({ store })
  const other = await fixture({ store, unionId: 'other-sales' })
  const follower = await fixture({ role: 'order_follower' })
  const anonymous = await fixture({ authenticated: false })
  t.after(() => Promise.all([owner.app.close(), other.app.close(), follower.app.close(), anonymous.app.close()]))
  assert.equal((await anonymous.request('GET', preference)).statusCode, 401)
  assert.equal((await follower.request('PUT', preference, { fields })).statusCode, 200)
  assert.equal((await owner.request('PUT', preference, { fields: ['supplier', 'sku'] })).statusCode, 400)
  assert.equal((await owner.request('PUT', preference, { fields, owner_union_id: 'other-sales' })).statusCode, 400)
  assert.equal((await owner.request('PUT', preference, { fields })).statusCode, 200)
  assert.deepEqual((await other.request('GET', preference)).json().fields, null)
  assert.equal(store.size, 1)
  assert(owner.queries.filter((query) => query.startsWith('INSERT')).every((query) => query.includes('ON CONFLICT (owner_union_id)')))
})

test('export writes the requested columns in selection order and rejects hidden records', async (t) => {
  const f = await fixture({ rows: [row('b', 'SC-B'), row('a', 'SC-A')] })
  t.after(() => f.app.close())
  const response = await f.request('POST', endpoint, { recordIds: ['a', 'b', 'a'], fields: ['recordId', 'sku'] })
  assert.equal(response.statusCode, 200)
  const encodedName = /filename\*=UTF-8''([^;]+)/.exec(String(response.headers['content-disposition']))?.[1] ?? ''
  assert.match(decodeURIComponent(encodedName), /^生产单自定义导出_\d{8}\.xlsx$/)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload)
  const sheet = workbook.getWorksheet('生产单')!
  assert.deepEqual([sheet.getCell('A1').value, sheet.getCell('B1').value], ['单据编号', '当前SKU'])
  assert.equal(sheet.getCell('A2').value, 'SC-A')
  assert.equal(sheet.getCell('A3').value, 'SC-B')
  assert.equal((await f.request('POST', endpoint, { recordIds: ['missing'], fields: ['sku'] })).statusCode, 403)
  assert(f.queries.filter((query) => query.includes('FROM production_orders po')).every((query) => query.startsWith('SELECT') && query.includes('po.salesperson_union_id')))
})

test('custom export follows list order instead of reverse click order and rejects invalid ordering', async (t) => {
  const f = await fixture({ rows: [row('b', 'SC-B'), row('a', 'SC-A')] })
  t.after(() => f.app.close())
  const listOrder = { sorts: [{ field: 'createdAt', direction: 'desc' }], personalView: false }
  const response = await f.request('POST', endpoint, { recordIds: ['a', 'b'], fields: ['recordId'], listOrder })
  assert.equal(response.statusCode, 200, response.body)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload)
  assert.deepEqual([2, 3].map((index) => workbook.worksheets[0]!.getCell(`A${index}`).value), ['SC-B', 'SC-A'])
  assert(f.queries.some((query) => query.includes('ORDER BY po.created_at DESC NULLS LAST, po.id DESC')))
  for (const sorts of [[{ field: 'unknown', direction: 'asc' }], [{ field: 'supplier', direction: 'asc' }]]) {
    const invalid = await f.request('POST', endpoint, { recordIds: ['a'], fields: ['recordId'], listOrder: { ...listOrder, sorts } })
    assert.equal(invalid.statusCode, sorts[0]!.field === 'supplier' ? 403 : 400, invalid.body)
  }
})

test('custom export rejects an empty selection before querying records', () => {
  assert.throws(() => parseProductionCustomExportBody({ recordIds: [], fields: ['sku'] }, ['sales']), /production_custom_export_invalid/)
  assert.deepEqual(parseProductionCustomExportBody({ recordIds: ['order-1'], fields: ['sku'] }, ['super_admin']).fields, ['sku'])
})

test('HTTP export embeds local and cached Feishu pictures across all attachment fields', async (t) => {
  const prefix = path.resolve(os.tmpdir(), 'aibj-custom-export-')
  const dataDir = await fs.mkdtemp(prefix)
  t.after(async () => {
    assert(path.resolve(dataDir).startsWith(prefix))
    await fs.rm(dataDir, { recursive: true, force: true })
  })
  const localId = '11111111-1111-4111-8111-111111111111'
  const missingId = '22222222-2222-4222-8222-222222222222'
  const buffer = await sharp({ create: { width: 120, height: 60, channels: 4, background: '#b0893d' } }).png().toBuffer()
  await fs.writeFile(path.join(dataDir, 'local.png'), buffer)
  await feishuMediaCache(path.join(dataDir, FEISHU_MEDIA_CACHE_DIR)).load('cached-test-image', undefined, async () => ({ buffer, contentType: 'image/png' }))
  const local = { asset_id: localId, name: 'image.png', content_type: 'image/png' }
  const cached = { file_token: 'cached-test-image', name: 'image.png' }
  const record = {
    ...row('a', 'SC-A'), product_images: [local, cached],
    list_payload: {
      customerLogos: [cached], cadImages: [local], packagingImages: [cached], sampleImages: [local],
      moldImages: [cached, { asset_id: missingId, name: 'missing.png' }, { file_token: 'not-read', name: 'mold.mp4' }],
      finalConfirmationImages: [local], dxfFiles: [{ file_token: 'not-read', name: 'drawing.dxf' }],
    },
  }
  const f = await fixture({ dataDir, rows: [record], assets: new Map([[localId, { storage_path: 'local.png', content_type: 'image/png', original_name: 'image.png' }]]) })
  t.after(() => f.app.close())
  const response = await f.request('POST', endpoint, {
    recordIds: ['a'], fields: ['customerLogos', 'sku', 'image', 'cadImages', 'dxfFiles', 'packagingImages', 'sampleImages', 'moldImages', 'finalConfirmationImages'],
  })
  assert.equal(response.statusCode, 200)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload)
  const sheet = workbook.getWorksheet('生产单')!
  assert.equal(sheet.getImages().length, 8)
  assert.deepEqual(sheet.getImages().map((picture) => picture.range.tl.nativeCol), [0, 2, 2, 3, 5, 6, 7, 8])
  assert.equal(sheet.getCell('C2').value, null)
  assert.equal(sheet.getCell('E2').value, 'drawing.dxf')
  assert.match(String(sheet.getCell('H2').value), /missing\.png（图片未导出/)
  assert.match(String(sheet.getCell('H2').value), /mold\.mp4/)
  assert(f.queries.some((query) => query.includes('FROM file_assets')))
  assert(!f.queries.some((query) => /^(INSERT|UPDATE|DELETE)/.test(query)))
  const reads = f.queries.length
  assert.equal((await f.request('POST', endpoint, { recordIds: ['a', 'hidden'], fields: ['image'] })).statusCode, 403)
  assert(!f.queries.slice(reads).some((query) => query.includes('FROM file_assets')))
})
