import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { normalizeProductionView, parseProductionSavedViews, productionRolePreset } from '../../web/src/productionSavedViews.js'
import { registerProductionPersonalViewRoutes } from './production-personal-views.js'

type Row = { id: string; owner_union_id: string; name: string; name_key: string; state: unknown; sort_order: number; is_default: boolean; created_at: string; updated_at: string }
type Store = { rows: Row[] }
const state = { order: ['sku'], visible: ['sku'], frozen: ['sku'], widths: { sku: 180 }, query: '', status: 'all', category: '', filters: [], sort: null, pageSize: 10 }
const id1 = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const id2 = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e2'

async function fixture(options: { authenticated?: boolean; role?: string; unionId?: string; store?: Store } = {}) {
  const store = options.store ?? { rows: [] }
  const unionId = options.unionId ?? 'sales-union'
  const execute = async (sql: string, values: unknown[] = []) => {
    const text = sql.replace(/\s+/g, ' ').trim()
    if (text.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: unionId, user_id: unionId + '-user', name: '测试用户', avatar_url: null, acting_as_role: null, gray_enabled: false }] }
    if (text.startsWith('SELECT DISTINCT r.code')) return { rows: options.role === 'purchaser' ? [{ code: 'purchaser' }] : [{ code: options.role ?? 'sales' }] }
    if (text.startsWith('SELECT feishu_union_id FROM users')) return { rows: [{ feishu_union_id: unionId }] }
    if (text.startsWith('SELECT id::text, name') && text.includes('FROM production_personal_views')) {
      const rows = text.includes('WHERE id = $1')
        ? store.rows.filter((row) => row.id === values[0] && row.owner_union_id === values[1])
        : store.rows.filter((row) => row.owner_union_id === values[0]).sort((a, b) => a.sort_order - b.sort_order)
      return { rows: rows.map((row) => ({ id: row.id, name: row.name, name_key: row.name_key, state: row.state, sort_order: row.sort_order, is_default: row.is_default, created_at: row.created_at, updated_at: row.updated_at })) }
    }
    if (text.startsWith('INSERT INTO production_personal_views')) {
      const [id, owner, name, nameKey, rawState, sortOrder, isDefault = false] = values as [string, string, string, string, string, number, boolean?]
      if (store.rows.some((row) => row.id === id || row.owner_union_id === owner && row.name_key === nameKey)) throw Object.assign(new Error('unique'), { code: '23505' })
      const row: Row = { id, owner_union_id: owner, name, name_key: nameKey, state: JSON.parse(rawState), sort_order: sortOrder, is_default: isDefault, created_at: '2026-10-30T00:00:00Z', updated_at: '2026-10-30T00:00:00Z' }
      store.rows.push(row)
      return { rows: [row] }
    }
    if (text.startsWith('UPDATE production_personal_views SET is_default = false')) {
      store.rows.filter((row) => row.owner_union_id === values[0]).forEach((row) => { row.is_default = false })
      return { rows: [] }
    }
    if (text.startsWith('UPDATE production_personal_views SET name =')) {
      const row = store.rows.find((item) => item.id === values[0] && item.owner_union_id === values[1])
      if (!row) return { rows: [] }
      if (store.rows.some((item) => item.id !== row.id && item.owner_union_id === row.owner_union_id && item.name_key === values[3])) throw Object.assign(new Error('unique'), { code: '23505' })
      row.name = values[2] as string; row.name_key = values[3] as string; row.state = JSON.parse(values[4] as string); row.is_default = values[5] as boolean
      return { rows: [{ id: row.id, name: row.name, state: row.state, sort_order: row.sort_order, is_default: row.is_default, created_at: row.created_at, updated_at: row.updated_at }] }
    }
    if (text.startsWith('UPDATE production_personal_views SET sort_order =')) {
      const row = store.rows.find((item) => item.id === values[0] && item.owner_union_id === values[1])
      if (row) row.sort_order = values[2] as number
      return { rows: [] }
    }
    if (text.startsWith('DELETE FROM production_personal_views')) {
      const index = store.rows.findIndex((row) => row.id === values[0] && row.owner_union_id === values[1])
      return { rows: index < 0 ? [] : [store.rows.splice(index, 1)[0]] }
    }
    return { rows: [] }
  }
  const pool = {
    query: execute,
    connect: async () => ({ query: execute, release() {} }),
  } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerProductionPersonalViewRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const request = (method: string, path: string, body?: unknown) => app.inject({ method, url: path, payload: body, headers: { cookie: 'test_session=test' } })
  return { app, store, request }
}

test('personal views require an active production role and an authenticated union-id session', async (t) => {
  const anonymous = await fixture({ authenticated: false })
  t.after(() => anonymous.app.close())
  assert.equal((await anonymous.request('GET', '/api/production-workspace/personal-views')).statusCode, 401)
  const forbidden = await fixture({ role: 'purchaser' })
  t.after(() => forbidden.app.close())
  assert.equal((await forbidden.request('GET', '/api/production-workspace/personal-views')).statusCode, 403)
})

test('personal views support create, update, default, reorder, delete and isolate by union id', async (t) => {
  const store: Store = { rows: [] }
  const owner = await fixture({ store })
  const other = await fixture({ store, unionId: 'other-union' })
  t.after(() => Promise.all([owner.app.close(), other.app.close()]))
  const created = await owner.request('POST', '/api/production-workspace/personal-views', { id: id1, name: '业务视图', state })
  assert.equal(created.statusCode, 201, created.body)
  assert.equal(created.json().view.name, '业务视图')
  assert.deepEqual(created.json().view.state.visible, ['sku'])
  assert.deepEqual((await other.request('GET', '/api/production-workspace/personal-views')).json().views, [])
  assert.equal((await owner.request('POST', '/api/production-workspace/personal-views', { id: id2, name: '业务视图', state })).statusCode, 409)
  assert.equal((await owner.request('PATCH', '/api/production-workspace/personal-views/' + id1, { name: '我的默认视图', isDefault: true })).json().view.isDefault, true)
  assert.equal((await owner.request('POST', '/api/production-workspace/personal-views', { id: id2, name: '复制视图', state })).statusCode, 201)
  const ordered = await owner.request('PUT', '/api/production-workspace/personal-views/order', { ids: [id2, id1] })
  assert.deepEqual(ordered.json().views.map((view: { id: string }) => view.id), [id2, id1])
  const deleted = await owner.request('DELETE', '/api/production-workspace/personal-views/' + id2)
  assert.deepEqual(deleted.json().views.map((view: { id: string }) => view.id), [id1])
  assert.equal((await other.request('DELETE', '/api/production-workspace/personal-views/' + id1)).statusCode, 404)
})

test('personal views save and read back current and legacy page sizes', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const base = '/api/production-workspace/personal-views'
  const pageSizes = [10, 50, 100, 500, 20, 200]
  for (const pageSize of pageSizes) {
    const response = await f.request('POST', base, { name: `每页${pageSize}条`, state: { ...state, pageSize } })
    assert.equal(response.statusCode, 201, response.body)
  }
  assert.deepEqual((await f.request('GET', base)).json().views.map((view: { state: { pageSize: number } }) => view.state.pageSize), pageSizes)
})

test('current personal view saves workflow scopes together with OR conditions and three sorting priorities', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const current = { ...state, status: 'product_media', category: 'system', query: 'MOR', filterLogic: 'or',
    filters: [{ field: 'handler', values: ['杨智凯'] }, { field: 'followerSku', values: ['MOR'], operator: 'contains' }],
    sorts: [{ field: 'createdAt', direction: 'desc' }, { field: 'sku', direction: 'asc' }, { field: 'handler', direction: 'asc' }],
  }
  const created = await f.request('POST', '/api/production-workspace/personal-views', { id: id1, name: '完整筛选', state: current })
  assert.equal(created.statusCode, 201, created.body)
  const edited = { ...current, status: 'mold_media', category: '', query: '' }
  const saved = await f.request('PATCH', '/api/production-workspace/personal-views/' + id1, { state: edited })
  assert.equal(saved.statusCode, 200, saved.body)
  const listed = (await f.request('GET', '/api/production-workspace/personal-views')).json().views
  assert.deepEqual(listed[0].state, edited)
  const unchanged = structuredClone(f.store.rows)
  for (const invalid of [{ filterLogic: 'invalid' }, { sorts: Array.from({ length: 4 }, () => ({ field: 'sku', direction: 'asc' })) }, { sorts: [{ field: 'sku', direction: 'invalid' }] }]) {
    assert.equal((await f.request('PATCH', '/api/production-workspace/personal-views/' + id1, { state: { ...edited, ...invalid } })).statusCode, 400)
  }
  assert.deepEqual(f.store.rows, unchanged)
})

test('personal view routes accept and round-trip actual frontend serialization, templates, copy and update', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const base = '/api/production-workspace/personal-views'
  const complex = normalizeProductionView({
    status: 'product_media', category: 'system', query: 'MOR',
    filters: [{ field: 'handler', values: ['杨智凯'] }, { field: 'followerSku', values: ['MOR'], operator: 'contains' }],
    sorts: [{ field: 'createdAt', direction: 'desc' }, { field: 'sku', direction: 'asc' }, { field: 'handler', direction: 'asc' }], pageSize: 500,
  })
  const payloads = [normalizeProductionView({}), ...(['and', 'or'] as const).map(filterLogic => ({ ...complex, filterLogic })),
    ...(['sales', 'order_follower', 'handoff', 'all'] as const).map(productionRolePreset)]
  for (const [index, serialized] of payloads.entries()) {
    const response = await f.request('POST', base, { name: `实际页面${index}`, state: serialized })
    assert.equal(response.statusCode, 201, response.body)
    assert.deepEqual(response.json().view.state, serialized)
  }
  const list = (await f.request('GET', base)).json()
  const frontendRead = parseProductionSavedViews(JSON.stringify(list.views))
  assert.deepEqual(frontendRead.map(item => item.state), payloads)
  const copy = await f.request('POST', base, { name: '页面复制', state: normalizeProductionView(frontendRead[2].state) })
  assert.equal(copy.statusCode, 201, copy.body)
  assert.deepEqual(copy.json().view.state, frontendRead[2].state)
  const changed = normalizeProductionView({ ...frontendRead[2].state, query: '变更搜索', status: 'mold_media' })
  const saved = await f.request('PATCH', base + '/' + copy.json().view.id, { state: changed })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.deepEqual(saved.json().view.state, changed)
})

test('stale browser imports cannot restore deleted views or populate an empty account', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const base = '/api/production-workspace/personal-views'
  const stale = { views: [{ id: id1, name: '旧设备视图', state, sortOrder: 0, isDefault: true }] }
  assert.equal((await f.request('POST', base + '/import', stale)).statusCode, 410)
  assert.deepEqual((await f.request('GET', base)).json().views, [])
  assert.equal((await f.request('POST', base, { id: id1, name: '我的视图', state })).statusCode, 201)
  assert.equal((await f.request('DELETE', base + '/' + id1)).statusCode, 200)
  // A different browser/origin can still hold this exact snapshot after deletion.
  assert.equal((await f.request('POST', base + '/import', stale)).statusCode, 410)
  assert.deepEqual((await f.request('GET', base)).json().views, [])
  assert.equal((await f.request('POST', base, { id: id2, name: '新建视图', state })).statusCode, 201)
  assert.equal((await f.request('POST', base, { name: '错误状态', state: { ...state, pageSize: 99 } })).statusCode, 400)
})
