import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionPublicColumnRoutes } from './production-public-columns.js'
import { buildApp } from './app.js'

const endpoint = '/api/production-workspace/public-columns'
const columns = { order: ['image', 'sku'], visible: ['sku'], frozen: [], widths: { sku: 240 } }
async function fixture(options: { unionId?: string; role?: string; authenticated?: boolean; store?: Map<string, unknown>; broken?: boolean; fullApp?: boolean } = {}) {
  const unionId = options.unionId ?? 'sales-union', store = options.store ?? new Map<string, unknown>()
  const queries: string[] = []
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    const query = sql.replace(/\s+/g, ' ').trim(); queries.push(query)
    if (query.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: unionId, user_id: 'local-user', name: '测试用户', acting_as_role: null }] }
    if (query.startsWith('SELECT DISTINCT r.code')) return { rows: [{ code: options.role ?? 'sales' }] }
    if (query.includes('production_public_column_preferences')) {
      if (options.broken) throw new Error('database offline')
      if (query.startsWith('INSERT')) store.set(values[0] as string, JSON.parse(values[1] as string))
      return { rows: store.has(values[0] as string) ? [{ columns: store.get(values[0] as string) }] : [] }
    }
    return { rows: [] }
  } } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  const app = options.fullApp ? await buildApp(config, pool) : Fastify()
  if (!options.fullApp) {
    await app.register(cookie)
    await registerProductionPublicColumnRoutes(app, config, pool)
  }
  const request = (method: 'GET' | 'PUT', body?: unknown) => app.inject({ method, url: endpoint, payload: body, headers: { cookie: 'test_session=test' } })
  return { app, request, store, queries }
}

test('the complete application routes public columns separately from production order ids', async (t) => {
  const f = await fixture({ fullApp: true }); t.after(() => f.app.close())
  const empty = await f.request('GET')
  assert.equal(empty.statusCode, 200)
  assert.equal(empty.json().columns, null)
  assert.equal((await f.request('PUT', columns)).statusCode, 200)
  assert.deepEqual((await f.request('GET')).json().columns, columns)
  assert(f.queries.every((query) => !query.includes('FROM production_orders')))
})
test('public columns require an authenticated production role', async (t) => {
  const anonymous = await fixture({ authenticated: false }), forbidden = await fixture({ role: 'purchaser' })
  t.after(() => Promise.all([anonymous.app.close(), forbidden.app.close()]))
  for (const method of ['GET', 'PUT'] as const) {
    assert.equal((await anonymous.request(method, method === 'PUT' ? columns : undefined)).statusCode, 401)
    assert.equal((await forbidden.request(method, method === 'PUT' ? columns : undefined)).statusCode, 403)
  }
})
test('public layout saves an explicit hiding choice after the required-column defaults are applied', async (t) => {
  const f = await fixture(); t.after(() => f.app.close())
  const current = { ...columns, order: [...columns.order, 'needsProductImages'], requiredColumnsVersion: 1 }
  assert.equal((await f.request('PUT', current)).statusCode, 200)
  assert.deepEqual((await f.request('GET')).json().columns, current)
})
test('public column upserts are idempotent and isolated by the session union id', async (t) => {
  const store = new Map<string, unknown>(), owner = await fixture({ store }), other = await fixture({ store, unionId: 'other-union' })
  t.after(() => Promise.all([owner.app.close(), other.app.close()]))
  assert.equal((await owner.request('GET')).json().columns, null)
  for (let i = 0; i < 2; i++) assert.equal((await owner.request('PUT', columns)).statusCode, 200)
  assert.equal(store.size, 1); assert.deepEqual((await owner.request('GET')).json().columns, columns)
  assert.equal((await other.request('GET')).json().columns, null)
  assert.equal((await other.request('PUT', { ...columns, widths: { sku: 320 } })).statusCode, 200)
  assert.deepEqual((await owner.request('GET')).json().columns, columns)
  assert(owner.queries.filter((query) => query.startsWith('INSERT')).every((query) => query.includes('ON CONFLICT (owner_union_id)')))
})
test('public columns reject temporary filters, identity overrides and malformed layouts', async (t) => {
  const f = await fixture(); t.after(() => f.app.close())
  for (const invalid of [{ ...columns, query: 'private' }, { ...columns, filters: [] }, { ...columns, owner_union_id: 'other' }, { ...columns, visible: [] }, { ...columns, widths: { sku: -1 } }]) assert.equal((await f.request('PUT', invalid)).statusCode, 400)
  assert.equal(f.store.size, 0)
})
test('database failure reports a request id and preserves the existing layout', async (t) => {
  const store = new Map<string, unknown>([['sales-union', columns]]), f = await fixture({ store, broken: true }); t.after(() => f.app.close())
  const response = await f.request('PUT', { ...columns, widths: { sku: 320 } })
  assert.equal(response.statusCode, 500); assert(response.json().requestId)
  assert.deepEqual(store.get('sales-union'), columns)
})
