import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { productionBusinessRequirementsSql, productionFollowerRequirementsSql } from './production-order-list-query.js'
import { MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS, canExportProductionInventory } from '../../shared/production-inventory-export.js'
import { loadProductionInventoryExportRows, parseProductionInventoryExportBody, registerProductionInventoryExportRoute } from './production-inventory-export.js'

const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' })
const row = (id = 'order-1') => ({
  id,
  business_id: 'SC202610270001',
  sku: '00123',
  business_requirements: '业务要求\n第二行',
  requirements: '跟单生产要求',
  supplier: '供应商',
  salesperson: '业务员甲',
  purchaser: '采购员甲',
  payload: {
    orderQuantity: 30,
    productImages: [{ asset_id: 'product-1', name: '产品图.png' }, { asset_id: 'product-2', name: '侧面.png' }],
    cadImages: [{ file_token: 'cad-1', name: 'CAD图.png' }],
  },
})
const input = { recordIds: ['order-1'], roles: new Set(['order_follower']), unionId: 'on_follower' }

test('inventory export is restricted to follower or administrator and respects supplier visibility', () => {
  for (const roles of [['order_follower'], ['super_admin'], ['super_admin', 'sales'], ['design_dev']]) assert.equal(canExportProductionInventory(roles), true)
  for (const roles of [[], ['sales'], ['quoter'], ['sales', 'design_dev'], ['sales', 'order_follower']]) assert.equal(canExportProductionInventory(roles), false)
})

test('inventory export validates bounds and whitespace before deduplicating record IDs', () => {
  assert.deepEqual(parseProductionInventoryExportBody({ recordIds: [' order-1 ', 'order-1', 'order-2'] }), ['order-1', 'order-2'])
  for (const body of [{}, { recordIds: [] }, { recordIds: [' '] }, { recordIds: [1] }, { recordIds: Array(MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS + 1).fill('order-1') }]) {
    assert.throws(() => parseProductionInventoryExportBody(body), /production_inventory_export_invalid/)
  }
})

test('inventory export uses the list SKU and follower requirements, preserves selection order and uses union ID name joins', async () => {
  let sql = ''
  let params: unknown[] = []
  const pool = { query: async (text: string, values: unknown[]) => { sql = text; params = values; return { rows: [row('order-1'), { ...row('order-2'), sku: 'SECOND', salesperson: null, purchaser: null }] } } } as unknown as Pool
  const result = await loadProductionInventoryExportRows(pool, config, { ...input, recordIds: ['order-2', 'order-1', 'order-2'] })
  assert.deepEqual(result.map((item) => item.sku), ['SECOND', '00123'])
  assert.equal(result[0]!.businessRequirements, '业务要求\n第二行')
  assert.equal(result[0]!.orderQuantity, 30)
  assert.equal(result[0]!.salesperson, '')
  assert.equal(result[0]!.purchaser, '')
  assert.deepEqual(result[0]!.productImages, [{ fileToken: 'product-1', name: '产品图.png' }, { fileToken: 'product-2', name: '侧面.png' }])
  assert.deepEqual(result[0]!.cadImages, [{ fileToken: 'cad-1', name: 'CAD图.png' }])
  assert.equal(result[1]!.salesperson, '业务员甲')
  assert.deepEqual(params, [['order-2', 'order-1'], 'on_follower'])
  assert.match(sql, /po.deleted_at IS NULL/)
  assert.match(sql, /po.create_method <> 'excel'/)
  assert.match(sql, /productionFlow' IS DISTINCT FROM 'feishu'/)
  assert.match(sql, /origin' = 'test'/)
  assert.ok(sql.includes('handler_union_id') && sql.includes('= $2'))
  assert.match(sql, /followerSku/)
  assert.match(sql, /SKU（跟单填写）/)
  assert.match(sql, /po\.sku/)
  const requirementsExpression = sql.slice(sql.indexOf(' AS sku,') + ' AS sku,'.length, sql.indexOf(' AS requirements,')).trim()
  assert.equal(requirementsExpression, productionFollowerRequirementsSql)
  assert.doesNotMatch(requirementsExpression, /productionRequirements|业务填写|产品描述/)
  assert.ok(sql.includes(productionBusinessRequirementsSql + ' AS business_requirements'))
  assert.match(sql, /purchaser.feishu_union_id/)
  assert.match(sql, /sales.feishu_union_id/)
  assert.doesNotMatch(sql, /open_id/)
  assert.ok(sql.includes('COUNT(*) > 1 AS ambiguous'))
})

test('inventory export rejects missing or newly invisible records atomically', async () => {
  for (const roles of [['order_follower'], ['design_dev']]) {
    let sql = ''
    let params: unknown[] = []
    const pool = { query: async (text: string, values: unknown[]) => {
      sql = text
      params = values
      return { rows: [row()] }
    } } as unknown as Pool
    await assert.rejects(loadProductionInventoryExportRows(pool, config, { ...input, roles, recordIds: ['order-1', 'other'] }), /production_inventory_export_record_forbidden/)
    assert.deepEqual(params, [['order-1', 'other'], input.unionId])
    assert.match(sql, /COALESCE\(po.handler_union_id, NULLIF\(po.payload->>'handlerId', ''\)\) = \$2/)
    assert.match(sql, /COALESCE\(BTRIM\(po.workflow_status\), ''\) <> '待指派跟单员'/)
    if (roles.includes('design_dev')) assert.match(sql, /po.salesperson_union_id = \$2 OR/)
  }
})

test('inventory export accepts the list SKU fallback and leaves missing fields blank', async () => {
  const fallbackPool = { query: async () => ({ rows: [{ ...row(), sku: 'BUSINESS' }] }) } as unknown as Pool
  assert.equal((await loadProductionInventoryExportRows(fallbackPool, config, input))[0]!.sku, 'BUSINESS')
  for (const missing of [{ sku: ' ', requirements: '生产要求' }, { sku: 'FOLLOW', requirements: null, business_requirements: null }, { sku: null, requirements: undefined }, { sku: '', requirements: ' \t ' }]) {
    const pool = { query: async () => ({ rows: [{ ...row(), ...missing }] }) } as unknown as Pool
    const [result] = await loadProductionInventoryExportRows(pool, config, input)
    assert.equal(result!.sku, missing.sku?.trim() || '')
    assert.equal(result!.requirements, missing.requirements?.trim() || '')
    if ('business_requirements' in missing) assert.equal(result!.businessRequirements, '')
  }
})

test('forbidden roles do not load export records', async () => {
  const pool = { query: async () => { throw new Error('must not query') } } as unknown as Pool
  for (const roles of [['sales'], ['design_dev', 'sales']]) {
    await assert.rejects(loadProductionInventoryExportRows(pool, config, { ...input, roles }), /production_inventory_export_forbidden/)
  }
})

test('inventory export reads current production order quantity without falling back to other quantities', async () => {
  const cases = [
    [0, 0], ['0', 0], [' 12.50 ', 12.5], [30, 30],
    [undefined, null], [null, null], ['', null], ['  ', null],
    [false, null], [[], null], [{}, null], ['invalid', null], [Infinity, null], [-1, null],
  ] as const
  for (const [quantity, expected] of cases) {
    const pool = { query: async () => ({ rows: [{ ...row(), payload: {
      orderQuantity: quantity, expectedQuantity: 999, fields: { 下单数量: 888, 数量: 777 },
    } }] }) } as unknown as Pool
    const [result] = await loadProductionInventoryExportRows(pool, config, input)
    assert.equal(result!.orderQuantity, expected, String(quantity))
  }
  for (const payload of [null, undefined, [], 'invalid']) {
    const pool = { query: async () => ({ rows: [{ ...row(), payload }] }) } as unknown as Pool
    assert.equal((await loadProductionInventoryExportRows(pool, config, input))[0]!.orderQuantity, null)
  }
})

async function fixture(t: test.TestContext, role: string, options: { rows?: unknown[]; authenticated?: boolean; fail?: boolean; assets?: Map<string, string>; unionId?: string } = {}) {
  const pool = { query: async (sql: string, values?: unknown[]) => {
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: options.unionId ?? 'on_follower', user_id: 'user-1', name: '测试跟单', acting_as_role: null, gray_enabled: true }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
    if (sql.includes('AS sku')) {
      if (options.fail) throw new Error('database unavailable')
      return { rows: options.rows ?? [row()] }
    }
    if (sql.includes('FROM file_assets')) {
      const storagePath = options.assets?.get(String(values?.[0]))
      return { rows: storagePath ? [{ storage_path: storagePath, content_type: 'image/png', original_name: '图片.png' }] : [] }
    }
    return { rows: [] }
  } } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerProductionInventoryExportRoute(app, config, pool)
  t.after(() => app.close())
  return (payload: unknown = { recordIds: ['order-1'] }) => app.inject({ method: 'POST', url: '/api/production-workspace/inventory-export', headers: { cookie: 'test_session=test-only' }, payload })
}

test('inventory HTTP export uses list ordering rather than reverse selection order', async (t) => {
  const request = await fixture(t, 'order_follower', { rows: [
    { ...row('new'), sku: 'FIRST', payload: {} }, { ...row('old'), sku: 'SECOND', payload: {} },
  ] })
  const response = await request({ recordIds: ['old', 'new'], listOrder: { sorts: [], personalView: false } })
  assert.equal(response.statusCode, 200, response.body)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload as never)
  assert.deepEqual([2, 3].map((index) => workbook.worksheets[0]!.getCell(`G${index}`).value), ['FIRST', 'SECOND'])
  const invalid = await request({ recordIds: ['old'], listOrder: { sorts: [{ field: 'createdAt', direction: 'sideways' }], personalView: false } })
  assert.equal(invalid.statusCode, 400)
})

test('HTTP export authenticates and returns a real XLSX with the template defaults', async (t) => {
  const request = await fixture(t, 'order_follower')
  const response = await request()
  assert.equal(response.statusCode, 200, response.body)
  assert.match(response.headers['content-type']!, /spreadsheetml/)
  assert.ok(response.headers['content-disposition']!.includes('filename*=UTF-8'))
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload as never)
  assert.equal(workbook.worksheets[0]!.columnCount, 83)
  assert.equal(workbook.worksheets[0]!.getCell('F1').value, 'LOGO图')
  assert.equal(workbook.worksheets[0]!.getCell('F2').value, null)
  assert.equal(workbook.worksheets[0]!.getCell('B1').value, '业务生产要求')
  assert.equal(workbook.worksheets[0]!.getCell('B2').value, '业务要求\n第二行')
  assert.equal(workbook.worksheets[0]!.getCell('D1').value, '下单数量')
  assert.equal(workbook.worksheets[0]!.getCell('D2').value, 30)
  assert.equal(workbook.worksheets[0]!.getCell('G2').value, '00123')
  assert.equal(workbook.worksheets[0]!.getCell('H2').value, '跟单生产要求')
  assert.equal(workbook.worksheets[0]!.getCell('I2').value, '等待开发')
  assert.equal(workbook.worksheets[0]!.getCell('W2').value, '默认仓库')
})

test('follower template export places the selected order’s saved business note between requirements and quantity', async (t) => {
  const notes = ['客户确认后安排\n第二行依样品生产', 0, '0', '', '  ', null, undefined]
  const rows = notes.map((remark, index) => ({
    ...row('order-' + index), sku: 'SKU-' + index,
    payload: {
      ...(remark === undefined ? {} : { remark }), orderQuantity: index,
      supplierNote: '供应商备注', fields: { 备注: '历史备注' },
    },
  }))
  const request = await fixture(t, 'order_follower', { rows })
  const response = await request({ recordIds: rows.map((item) => item.id) })
  assert.equal(response.statusCode, 200)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload as never)
  const sheet = workbook.worksheets[0]!
  assert.deepEqual(['B1', 'C1', 'D1'].map((cell) => sheet.getCell(cell).value), ['业务生产要求', '业务备注', '下单数量'])
  assert.deepEqual(rows.map((_, index) => sheet.getCell(index + 2, 3).value), [notes[0], '0', '0', null, null, null, null])
  assert.equal(sheet.getCell('B2').value, '业务要求\n第二行')
  assert.equal(sheet.getCell('C2').alignment.wrapText, true)
  assert.equal(sheet.getCell('D2').value, 0)
  assert.equal(sheet.getCell('G2').value, 'SKU-0')
  for (const cell of ['BC2', 'BD2', 'BE2']) assert.equal(sheet.getCell(cell).value, null)
})

test('design developer HTTP export returns an XLSX for a visible selected production order', async (t) => {
  const request = await fixture(t, 'design_dev')
  const response = await request()
  assert.equal(response.statusCode, 200, response.body)
  assert.match(response.headers['content-type']!, /spreadsheetml/)
})

test('HTTP export retains all 39 selected rows with blank fields in a real XLSX', async (t) => {
  const rows = Array.from({ length: 39 }, (_, index) => ({
    ...row(`order-${index + 1}`),
    sku: index === 0 ? '00123' : index % 2 ? null : ' ',
    requirements: index === 0 ? '生产要求' : index % 2 ? ' ' : null,
    supplier: null, salesperson: null, purchaser: null,
    payload: {},
  }))
  const request = await fixture(t, 'order_follower', { rows })
  const response = await request({ recordIds: rows.map((item) => item.id).reverse() })
  assert.equal(response.statusCode, 200, response.body)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.rowCount, 40)
  for (let index = 2; index <= 40; index += 1) {
    assert.equal(sheet.getCell(`G${index}`).value, index === 40 ? '00123' : null)
    assert.equal(sheet.getCell(`H${index}`).value, index === 40 ? '生产要求' : null)
    assert.equal(sheet.getCell(`I${index}`).value, '等待开发')
    assert.equal(sheet.getCell(`W${index}`).value, '默认仓库')
    assert.equal(sheet.getCell(`B${index}`).value, '业务要求\n第二行')
    for (const column of ['C', 'D', 'E', 'F', 'AC', 'AH', 'AI', 'CE']) assert.equal(sheet.getCell(`${column}${index}`).value, null)
  }
})

test('HTTP export downloads every local product, CAD and LOGO image as separate pictures', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-inventory-images-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const assets = new Map<string, string>()
  const refs = []
  const colors = ['#ee6666', '#66cc66', '#6666ee', '#eeee66', '#ee66ee', '#66eeee']
  for (const [index, background] of colors.entries()) {
    const id = `aaaaaaaa-bbbb-4ccc-8ddd-${String(index + 1).padStart(12, '0')}`
    const filename = path.join(directory, `${index}.png`)
    await writeFile(filename, await sharp({ create: { width: 40, height: 20, channels: 4, background } }).png().toBuffer())
    assets.set(id, filename)
    refs.push({ asset_id: id, name: `图片${index + 1}.png` })
  }
  const request = await fixture(t, 'order_follower', { assets, rows: [
    { ...row(), payload: { productImages: refs.slice(0, 2), cadImages: refs.slice(2, 4), customerLogos: refs.slice(4, 6) } },
  ] })
  const response = await request()
  assert.equal(response.statusCode, 200)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload as never)
  const sheet = workbook.worksheets[0]!
  const pictures = sheet.getImages()
  assert.deepEqual(pictures.map((picture) => [picture.range.tl.nativeCol, picture.range.tl.nativeRow]), [
    [0, 1], [0, 1], [4, 1], [4, 1], [5, 1], [5, 1],
  ])
  const pixels = []
  for (const picture of pictures) {
    const media = workbook.getImage(picture.imageId as unknown as number)
    const { data, info } = await sharp(Buffer.from(media.buffer!)).raw().toBuffer({ resolveWithObject: true })
    assert.equal(info.width, 40)
    assert.equal(info.height, 20)
    pixels.push([...data.slice(0, 3)])
  }
  assert.deepEqual(pixels, [[238, 102, 102], [102, 204, 102], [102, 102, 238], [238, 238, 102], [238, 102, 238], [102, 238, 238]])
  for (const cell of ['A2', 'E2', 'F2']) assert.equal(sheet.getCell(cell).value, null)
})

test('HTTP export handles expired login, forbidden role, missing records and database failure', async (t) => {
  for (const [role, options, status, code] of [
    ['order_follower', { authenticated: false }, 401, 'unauthenticated'],
    ['sales', {}, 403, 'production_inventory_export_forbidden'],
    ['sales', { unionId: 'on_follower' }, 403, 'production_inventory_export_forbidden'],
    ['order_follower', { rows: [] }, 403, 'production_inventory_export_record_forbidden'],
    ['order_follower', { fail: true }, 500, 'production_inventory_export_failed'],
  ] as const) {
    const request = await fixture(t, role, options)
    const response = await request()
    assert.equal(response.statusCode, status, response.body)
    assert.equal(response.json().error, code)
  }
})
