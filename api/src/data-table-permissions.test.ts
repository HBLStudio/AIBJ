import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { DATA_WORKSPACE_TABLE_NAMES } from '../../shared/reference-config.js'
import { getDataTablePermissions } from './data-table-permissions.js'
import { registerDataTablePermissionRoutes } from './data-table-permission-routes.js'
import { registerReferenceDataRoutes } from './reference-data-routes.js'
import { registerDataWorkspaceViewRoutes } from './data-workspace-views.js'
import { registerFeishuAuth } from './feishu-auth.js'
import { registerExchangeRateRoutes } from './exchange-rates.js'
import { registerDataWorkspaceNavOrderRoutes } from './data-workspace-nav-order.js'

const category = '石头表'
const base = `/api/data/tables/${encodeURIComponent(category)}`
type Grant = { category: string | null; permission: string | null; manager: boolean }
const editor: Grant = { category, permission: 'edit', manager: false }
const reader: Grant = { category, permission: 'read', manager: false }
const manager: Grant = { category: null, permission: null, manager: true }
const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })

test('managers read every table but edit only explicitly granted tables; preview never adds rights', async () => {
  for (const actingAsRole of [null, 'super_admin', 'quoter', 'sales']) {
    const pool = { query: async () => ({ rows: [manager, { ...editor, manager: true }] }) } as never
    const permissions = await getDataTablePermissions(pool, { unionId: 'manager', actingAsRole })
    assert.equal(permissions.size, DATA_WORKSPACE_TABLE_NAMES.length)
    assert.deepEqual(permissions.get(category), { canRead: true, canEdit: true, canManage: !actingAsRole })
    assert.deepEqual(permissions.get('链条表'), { canRead: true, canEdit: false, canManage: !actingAsRole })
  }
})

test('direct edit implies read; inactive/ungranted users have no table access regardless of role preview', async () => {
  const pool = { query: async () => ({ rows: [editor] }) } as never
  assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'sales' })).get(category), { canRead: true, canEdit: true, canManage: false })
  for (const actingAsRole of [null, 'super_admin', 'quoter']) {
    const empty = { query: async () => ({ rows: [] }) } as never
    assert.equal([...(await getDataTablePermissions(empty, { unionId: 'inactive', actingAsRole })).values()].some((p) => p.canRead || p.canEdit || p.canManage), false)
  }
})

async function fixture(grants: Grant[], options: { actingRole?: string; active?: boolean; changed?: boolean; fail?: boolean; failConnect?: boolean } = {}) {
  const queries: string[] = []
  const writes: string[] = []
  let savedNav: string[] = []
  const client = {
    query: async (sql: string) => {
      writes.push(sql)
      if (sql.includes('SELECT is_active')) return { rows: [{ is_active: options.active !== false }] }
      if (options.fail && sql.includes('INSERT INTO data_table_grants')) throw new Error('db_unavailable')
      if (sql.includes('RETURNING union_id')) return { rows: options.changed === false ? [] : [{ union_id: 'target' }] }
      return { rows: [] }
    },
    release: () => writes.push('RELEASE'),
  }
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    queries.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'actor', name: 'Actor', user_id: null, acting_as_role: options.actingRole ?? null }] }
    if (sql.includes('LEFT JOIN data_table_grants')) return { rows: grants }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales', name: '业务员' }] }
    if (sql.includes('INSERT INTO data_workspace_nav_order')) savedNav = JSON.parse(String(values[0]))
    return { rows: [] }
  }, connect: async () => { if (options.failConnect) throw new Error('connect_failed'); return client } } as never
  const app = Fastify()
  await app.register(cookie)
  await registerReferenceDataRoutes(app, config, pool)
  await registerDataTablePermissionRoutes(app, config, pool)
  await registerDataWorkspaceViewRoutes(app, config, pool)
  await registerFeishuAuth(app, config, pool)
  await registerExchangeRateRoutes(app, config, pool)
  await registerDataWorkspaceNavOrderRoutes(app, config, pool)
  return { app, writes, queries, savedNav: () => savedNav, inject: (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, payload, cookies: { test_session: 'session' } }) }
}

test('every table data read path and personal view path rejects inaccessible tables before reading records', async (t) => {
  const f = await fixture([])
  t.after(() => f.app.close())
  for (const path of ['/records', '/records/id', '/duplicate-marks', '/change-logs', '/views']) {
    const response = await f.inject('GET', base + path)
    assert.equal(response.statusCode, 403, path)
  }
  for (const path of ['/api/data/tables', '/api/data/purchasers']) assert.equal((await f.inject('GET', path)).statusCode, 403)
  assert.equal((await f.inject('POST', base + '/views', {})).statusCode, 403)
  assert.equal(f.queries.some((sql) => sql.includes('FROM reference_records')), false)
})

test('supplier import requires explicit roster edit even for another table editor or manager', async (t) => {
  for (const grants of [[], [reader], [editor], [manager], [{ category: '供应商花名册', permission: 'read', manager: false }]]) {
    const f = await fixture(grants)
    t.after(() => f.app.close())
    assert.equal((await f.inject('POST', '/api/data/suppliers/import', { rows: [] })).statusCode, 403)
    assert.equal(f.writes.length, 0)
  }
})

test('supplier importer validates the whole batch before creating and does not accept unknown purchasers', async (t) => {
  const f = await fixture([{ category: '供应商花名册', permission: 'edit', manager: false }])
  t.after(() => f.app.close())
  for (const rows of [[], [{ rowNumber: 2, supplierName: '供应商甲', purchaser: 'ou_bad' }]]) {
    const response = await f.inject('POST', '/api/data/suppliers/import', { rows })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error, 'supplier_import_invalid')
  }
  assert.deepEqual(f.writes, [])
})

test('legacy exchange-rate endpoints cannot bypass explicit table permissions', async (t) => {
  const f = await fixture([manager])
  const denied = await fixture([])
  t.after(() => f.app.close())
  t.after(() => denied.app.close())
  assert.equal((await denied.inject('GET', '/api/exchange-rates')).statusCode, 403)
  assert.equal((await f.inject('POST', '/api/exchange-rates', { currency: 'USD', month: '2026-10', rateToRmb: 7 })).statusCode, 403)
  assert.equal((await f.inject('PUT', '/api/exchange-rates/managers', { unionId: 'target', enabled: true })).statusCode, 410)
  assert.deepEqual(f.writes, [])
  const rateReader = await fixture([{ category: '汇率维护', permission: 'read', manager: false }])
  t.after(() => rateReader.app.close())
  const rates = await rateReader.inject('GET', '/api/exchange-rates')
  assert.equal(rates.statusCode, 200)
  assert.deepEqual(rates.json().managers, [])
  assert.equal(rateReader.queries.some((sql) => sql.includes('FROM data_table_grants m')), false)
})

test('limited readers reorder visible tables without moving or exposing hidden ones', async (t) => {
  const f = await fixture([reader, { category: '链条表', permission: 'read', manager: false }])
  t.after(() => f.app.close())
  const response = await f.inject('PUT', '/api/data/nav-order', { categories: ['链条表', category] })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json().categories, ['链条表', category])
  const positions = DATA_WORKSPACE_TABLE_NAMES.map((name) => name === '石头表' ? '链条表' : name === '链条表' ? '石头表' : name)
  assert.deepEqual(f.savedNav(), positions)
})

test('connection failures return a readable save failure without committing permissions', async (t) => {
  const f = await fixture([manager], { failConnect: true })
  t.after(() => f.app.close())
  const response = await f.inject('PUT', base + '/permissions', { unionId: 'target', permission: 'edit', enabled: true })
  assert.equal(response.statusCode, 503)
  assert.equal(response.json().error, 'data_table_permission_save_failed')
  assert.deepEqual(f.writes, [])
})

test('readers and permission managers cannot write via create, edit, delete, image, paste or fill endpoints', async (t) => {
  for (const grants of [[reader], [manager]]) {
    const f = await fixture(grants)
    t.after(() => f.app.close())
    for (const [method, path] of [['POST', '/records'], ['PUT', '/records/id'], ['DELETE', '/records/id'], ['PUT', '/records/id/images'], ['PUT', '/records/batch'], ['PUT', '/records/paste']] as const) {
      const response = await f.inject(method, base + path)
      assert.equal(response.statusCode, 403, path)
      assert.equal(response.json().error, 'data_table_edit_forbidden')
    }
    assert.deepEqual(f.writes, [])
  }
})

test('table list is filtered; a direct grant gives a non-quoter the data navigation permission', async (t) => {
  const f = await fixture([reader])
  t.after(() => f.app.close())
  const response = await f.inject('GET', '/api/data/tables')
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json().tables.map((item: { category: string }) => item.category), [category])
  assert.deepEqual(response.json().tables[0].permissions, { canRead: true, canEdit: false, canManage: false })
  const me = await f.inject('GET', '/api/auth/me')
  assert.equal(me.statusCode, 200)
  assert.equal(me.json().user.roles[0].code, 'sales')
  assert.equal(me.json().user.permissions.some((p: { workspace: string }) => p.workspace === 'data'), true)
  assert.equal((await f.inject('POST', base + '/records', {})).statusCode, 403)
})

test('explicit editors pass the write guard, but cannot manage permissions', async (t) => {
  const f = await fixture([editor])
  t.after(() => f.app.close())
  assert.equal((await f.inject('POST', base + '/records', {})).statusCode, 400)
  assert.equal((await f.inject('GET', base + '/permissions')).statusCode, 403)
  assert.equal((await f.inject('PUT', base + '/permissions', { unionId: 'target', permission: 'edit', enabled: true })).statusCode, 403)
  assert.equal((await f.inject('GET', '/api/data/permission-people?q=员工')).statusCode, 403)
})

test('permission updates audit actual changes, are idempotent and roll back on failure', async (t) => {
  for (const options of [{}, { changed: false }, { fail: true }, { active: false }]) {
    const f = await fixture([manager], options)
    t.after(() => f.app.close())
    const response = await f.inject('PUT', base + '/permissions', { unionId: 'target', permission: 'edit', enabled: true })
    assert.equal(response.statusCode, options.fail ? 503 : options.active === false ? 400 : 200)
    assert.equal(f.writes.some((sql) => sql.includes('INSERT INTO data_table_permission_events')), !options.fail && options.active !== false && options.changed !== false)
    assert.equal(f.writes.includes('COMMIT'), !options.fail && options.active !== false)
    assert.equal(f.writes.includes('ROLLBACK'), Boolean(options.fail || options.active === false))
    assert.equal(f.writes.at(-1), 'RELEASE')
  }
})

test('inactive grants can be removed; previewing managers cannot change or search permissions', async (t) => {
  const f = await fixture([manager], { active: false })
  const preview = await fixture([manager], { actingRole: 'super_admin' })
  t.after(() => f.app.close())
  t.after(() => preview.app.close())
  assert.equal((await f.inject('PUT', base + '/permissions', { unionId: 'target', permission: 'read', enabled: false })).statusCode, 200)
  assert.equal(f.writes.some((sql) => sql.includes('DELETE FROM data_table_grants')), true)
  assert.equal((await preview.inject('PUT', base + '/permissions', { unionId: 'target', permission: 'read', enabled: true })).statusCode, 403)
  assert.equal((await preview.inject('GET', '/api/data/permission-people?q=员工')).statusCode, 403)
  assert.equal((await preview.app.inject({ method: 'GET', url: base + '/permissions' })).statusCode, 401)
})
