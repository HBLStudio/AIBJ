import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import ExcelJS from 'exceljs'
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
    productImages: [{ asset_id: 'product-1', name: '产品图.png' }, { asset_id: 'product-2', name: '侧面.png' }],
    cadImages: [{ file_token: 'cad-1', name: 'CAD图.png' }],
  },
})
const input = { recordIds: ['order-1'], roles: new Set(['order_follower']), unionId: 'on_follower' }

test('inventory export is restricted to follower or administrator and respects supplier visibility', () => {
  for (const roles of [['order_follower'], ['super_admin'], ['super_admin', 'sales']]) assert.equal(canExportProductionInventory(roles), true)
  for (const roles of [[], ['sales'], ['quoter'], ['design_dev'], ['sales', 'order_follower']]) assert.equal(canExportProductionInventory(roles), false)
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
  const pool = { query: async () => ({ rows: [row()] }) } as unknown as Pool
  await assert.rejects(loadProductionInventoryExportRows(pool, config, { ...input, recordIds: ['order-1', 'other'] }), /production_inventory_export_record_forbidden/)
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
  await assert.rejects(loadProductionInventoryExportRows(pool, config, { ...input, roles: ['sales'] }), /production_inventory_export_forbidden/)
})

async function fixture(t: test.TestContext, role: string, options: { rows?: unknown[]; authenticated?: boolean; fail?: boolean } = {}) {
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'on_follower', user_id: 'user-1', name: '测试跟单', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
    if (sql.includes('AS sku')) {
      if (options.fail) throw new Error('database unavailable')
      return { rows: options.rows ?? [row()] }
    }
    return { rows: [] }
  } } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerProductionInventoryExportRoute(app, config, pool)
  t.after(() => app.close())
  return (payload = { recordIds: ['order-1'] }) => app.inject({ method: 'POST', url: '/api/production-workspace/inventory-export', headers: { cookie: 'test_session=test-only' }, payload })
}

test('HTTP export authenticates and returns a real XLSX with the template defaults', async (t) => {
  const request = await fixture(t, 'order_follower')
  const response = await request()
  assert.equal(response.statusCode, 200, response.body)
  assert.match(response.headers['content-type']!, /spreadsheetml/)
  assert.ok(response.headers['content-disposition']!.includes('filename*=UTF-8'))
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload as never)
  assert.equal(workbook.worksheets[0]!.columnCount, 81)
  assert.equal(workbook.worksheets[0]!.getCell('D1').value, 'LOGO图')
  assert.equal(workbook.worksheets[0]!.getCell('D2').value, null)
  assert.equal(workbook.worksheets[0]!.getCell('B1').value, '业务生产要求')
  assert.equal(workbook.worksheets[0]!.getCell('B2').value, '业务要求\n第二行')
  assert.equal(workbook.worksheets[0]!.getCell('E2').value, '00123')
  assert.equal(workbook.worksheets[0]!.getCell('F2').value, '跟单生产要求')
  assert.equal(workbook.worksheets[0]!.getCell('G2').value, '等待开发')
  assert.equal(workbook.worksheets[0]!.getCell('U2').value, '默认仓库')
})

test('HTTP export retains all 39 selected rows with blank fields in a real XLSX', async (t) => {
  const rows = Array.from({ length: 39 }, (_, index) => ({
    ...row(`order-${index + 1}`),
    sku: index === 0 ? '00123' : index % 2 ? null : ' ',
    requirements: index === 0 ? '生产要求' : index % 2 ? ' ' : null,
    supplier: null, salesperson: null, purchaser: null,
  }))
  const request = await fixture(t, 'order_follower', { rows })
  const response = await request({ recordIds: rows.map((item) => item.id).reverse() })
  assert.equal(response.statusCode, 200, response.body)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.rowCount, 40)
  for (let index = 2; index <= 40; index += 1) {
    assert.equal(sheet.getCell(`E${index}`).value, index === 40 ? '00123' : null)
    assert.equal(sheet.getCell(`F${index}`).value, index === 40 ? '生产要求' : null)
    assert.equal(sheet.getCell(`G${index}`).value, '等待开发')
    assert.equal(sheet.getCell(`U${index}`).value, '默认仓库')
    assert.equal(sheet.getCell(`B${index}`).value, '业务要求\n第二行')
    for (const column of ['C', 'D', 'AA', 'AF', 'AG', 'CC']) assert.equal(sheet.getCell(`${column}${index}`).value, null)
  }
})

test('HTTP export handles expired login, forbidden role, missing records and database failure', async (t) => {
  for (const [role, options, status, code] of [
    ['order_follower', { authenticated: false }, 401, 'unauthenticated'],
    ['sales', {}, 403, 'production_inventory_export_forbidden'],
    ['order_follower', { rows: [] }, 403, 'production_inventory_export_record_forbidden'],
    ['order_follower', { fail: true }, 500, 'production_inventory_export_failed'],
  ] as const) {
    const request = await fixture(t, role, options)
    const response = await request()
    assert.equal(response.statusCode, status, response.body)
    assert.equal(response.json().error, code)
  }
})
