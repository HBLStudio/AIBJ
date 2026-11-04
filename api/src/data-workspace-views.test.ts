import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerDataWorkspaceViewRoutes } from './data-workspace-views.js'

const category = '供应商花名册'
const endpoint = '/api/data/tables/' + encodeURIComponent(category) + '/views'
async function fixture(edit: boolean, authenticated = true) {
  const queries: string[] = []
  const execute = async (sql: string) => {
    queries.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: authenticated ? [{ union_id: edit ? 'editor' : 'reader', user_id: 'user', name: '测试', acting_as_role: null }] : [] }
    if (sql.includes('FROM users u LEFT JOIN data_table_grants')) return { rows: [{ category, permission: edit ? 'edit' : 'read', manager: false }] }
    if (sql.includes('FROM data_workspace_public_views')) return { rows: [{ id: '00000000-0000-4000-8000-000000000011', name: '共享视图', kind: 'table', state: {}, sort_order: 0, is_default: true, revision: 1 }] }
    return { rows: [] }
  }
  const pool = { query: execute, connect: async () => ({ query: execute, release() {} }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerDataWorkspaceViewRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const request = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT', path = endpoint, payload?: unknown) => app.inject({ method, url: path, payload, headers: { cookie: 'test_session=public-view-test' } })
  return { app, request, queries }
}

test('readers and editors receive the same table public views without owner filtering', async (t) => {
  const reader = await fixture(false), editor = await fixture(true)
  t.after(() => Promise.all([reader.app.close(), editor.app.close()]))
  const a = await reader.request('GET'), b = await editor.request('GET')
  assert.equal(a.statusCode, 200, a.body)
  assert.deepEqual(a.json().views, b.json().views)
  assert.equal(a.json().views[0].name, '共享视图')
  assert.equal(a.json().views[0].isDefault, true)
  assert.doesNotMatch(reader.queries.find((sql) => sql.includes('FROM data_workspace_public_views'))!, /owner_union_id/)
})

test('read-only users cannot create rename save reorder delete or import public views', async (t) => {
  const f = await fixture(false); t.after(() => f.app.close())
  for (const [method, suffix, body] of [
    ['POST', '', { name: '禁止创建' }], ['PATCH', '/00000000-0000-4000-8000-000000000011', { name: '禁止改名', revision: 1 }],
    ['DELETE', '/00000000-0000-4000-8000-000000000011', { revision: 1 }], ['PUT', '/order', { ids: [] }], ['POST', '/import', { views: [] }],
  ] as const) {
    const response = await f.request(method, endpoint + suffix, body)
    assert.equal(response.statusCode, 403, method + ': ' + response.body)
  }
  assert.equal(f.queries.some((sql) => /INSERT|UPDATE|DELETE/.test(sql)), false)
})

test('public views require a login and reject legacy local imports', async (t) => {
  const anonymous = await fixture(false, false), editor = await fixture(true)
  t.after(() => Promise.all([anonymous.app.close(), editor.app.close()]))
  assert.equal((await anonymous.request('GET')).statusCode, 401)
  assert.equal((await editor.request('POST', endpoint + '/import', { views: [] })).statusCode, 410)
})
