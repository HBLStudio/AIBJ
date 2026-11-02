import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import ExcelJS from 'exceljs'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { parseProductionCustomExportBody, registerProductionCustomExportRoutes } from './production-custom-export.js'
import { buildApp } from './app.js'

const preference = '/api/production-workspace/custom-export/preference'
const endpoint = '/api/production-workspace/custom-export'
const fields = ['remark', 'sku']

async function fixture(options: { unionId?: string; role?: string; authenticated?: boolean; store?: Map<string, unknown>; rows?: Record<string, unknown>[]; broken?: boolean; fullApp?: boolean } = {}) {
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
    return { rows: [] }
  } } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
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

test('the application exposes custom export separately from a production order id', async (t) => {
  const f = await fixture({ fullApp: true })
  t.after(() => f.app.close())
  const response = await f.request('GET', preference)
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().fields, null)
  assert.equal((await f.request('PUT', preference, { fields })).statusCode, 200)
  assert.deepEqual((await f.request('GET', preference)).json().fields, fields)
})

test('preferences belong to the signed-in sales account', async (t) => {
  const store = new Map<string, unknown>()
  const owner = await fixture({ store })
  const other = await fixture({ store, unionId: 'other-sales' })
  const follower = await fixture({ role: 'order_follower' })
  const anonymous = await fixture({ authenticated: false })
  t.after(() => Promise.all([owner.app.close(), other.app.close(), follower.app.close(), anonymous.app.close()]))
  assert.equal((await anonymous.request('GET', preference)).statusCode, 401)
  assert.equal((await follower.request('PUT', preference, { fields })).statusCode, 403)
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
  assert.deepEqual([sheet.getCell('A1').value, sheet.getCell('B1').value], ['记录 ID', 'SKU'])
  assert.equal(sheet.getCell('A2').value, 'SC-A')
  assert.equal(sheet.getCell('A3').value, 'SC-B')
  assert.equal((await f.request('POST', endpoint, { recordIds: ['missing'], fields: ['sku'] })).statusCode, 403)
  assert(f.queries.filter((query) => query.includes('FROM production_orders po')).every((query) => query.startsWith('SELECT') && query.includes('po.salesperson_union_id')))
})

test('custom export rejects an empty selection before querying records', () => {
  assert.throws(() => parseProductionCustomExportBody({ recordIds: [], fields: ['sku'] }, ['sales']), /production_custom_export_invalid/)
  assert.throws(() => parseProductionCustomExportBody({ recordIds: ['order-1'], fields: ['sku'] }, ['super_admin']), /production_custom_export_forbidden/)
})
