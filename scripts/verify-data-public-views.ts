import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import pg, { type Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../shared/config.js'
import { registerDataWorkspaceViewRoutes } from '../api/src/data-workspace-views.js'

const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
const retained = 'on_e9362053db85b48d80c567124032c039'
const category = '供应商花名册', endpoint = '/api/data/tables/' + encodeURIComponent(category) + '/views'
const id1 = '00000000-0000-4000-8000-000000000011', id2 = '00000000-0000-4000-8000-000000000012'
const ids = [id1, id2]
const tests: string[] = []
const app = Fastify()
await client.connect()
try {
  await client.query('BEGIN')
  await client.query('SET LOCAL search_path = pg_temp, public')
  await client.query(`CREATE TEMP TABLE users (feishu_union_id text, name text, is_active boolean);
    CREATE TEMP TABLE data_workspace_views (id uuid PRIMARY KEY, owner_union_id text, category text, name text, kind text, state jsonb, sort_order integer, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());`)
  await client.query("INSERT INTO users VALUES ($1, '黄彬琳', true)", [retained])
  await client.query(`INSERT INTO data_workspace_views(id,owner_union_id,category,name,kind,state,sort_order) VALUES
    ($1,$3,$4,'重复判断','table','{"duplicateKeyFields":["供应商名称"],"groupField":"供应商名称"}',0),
    ($2,$3,$4,'表格','table','{}',1),
    (gen_random_uuid(),'other',$4,'别人的私有视图','table','{}',0)`, [id1, id2, retained, category])
  const before = (await client.query('SELECT id, state, name FROM data_workspace_views WHERE owner_union_id = $1 ORDER BY id', [retained])).rows
  await client.query(await readFile('db/migrations/118_data_workspace_public_views.sql', 'utf8'))
  assert.deepEqual((await client.query('SELECT id,state,name FROM data_workspace_public_views ORDER BY id')).rows, before)
  assert.equal((await client.query("SELECT count(*)::int AS n FROM data_workspace_views WHERE owner_union_id <> $1", [retained])).rows[0].n, 0)
  assert.equal((await client.query('SELECT count(*)::int AS n FROM data_workspace_view_retirement_backup')).rows[0].n, 3)
  assert.equal((await client.query('SELECT count(*)::int AS n FROM data_workspace_public_views WHERE is_default')).rows[0].n, 1)
  tests.push('migration retains exact owner state, retires other views, snapshots all rows')
  const execute = async (sql: string, values: unknown[] = []) => {
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 }
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'editor', user_id: 'editor', name: '测试', acting_as_role: null }] }
    if (sql.includes('FROM users u LEFT JOIN data_table_grants')) return { rows: [{ category, permission: 'edit', manager: false }] }
    return client.query(sql, values)
  }
  const pool = { query: execute, connect: async () => ({ query: execute, release() {} }) } as unknown as Pool
  await app.register(cookie)
  await registerDataWorkspaceViewRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const request = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', suffix = '', payload?: unknown) => app.inject({ method, url: endpoint + suffix, payload, headers: { cookie: 'test_session=isolated-test' } })
  let rows = (await request('GET')).json().views
  assert.equal(rows.length, 2)
  const saved = await request('PATCH', '/' + id1, { revision: 1, state: { search: '已保存', columnFilters: [{ field: '采购员', values: [], empty: 'not_empty' }] } })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().view.revision, 2)
  assert.equal(saved.json().view.state.search, '已保存')
  const conflict = await request('PATCH', '/' + id1, { revision: 1, state: { search: '不应覆盖' } })
  assert.equal(conflict.statusCode, 409)
  assert.equal((await request('GET')).json().views[0].state.search, '已保存')
  tests.push('explicit save persists state and rejects stale revision without overwriting')
  assert.equal((await request('PATCH', '/' + id2, { revision: 1, isDefault: true })).statusCode, 200)
  rows = (await request('GET')).json().views
  assert.equal(rows.filter((row: { isDefault: boolean }) => row.isDefault).length, 1)
  assert.equal(rows.find((row: { id: string }) => row.id === id2).isDefault, true)
  const order = await request('PUT', '/order', { views: [...rows].reverse().map((row: { id: string; revision: number }) => ({ id: row.id, revision: row.revision })) })
  assert.equal(order.statusCode, 200, order.body)
  assert.deepEqual(order.json().views.map((row: { id: string }) => row.id), [id2,id1])
  assert.equal((await request('PUT', '/order', { views: rows.map((row: { id: string; revision: number }) => ({ id: row.id, revision: row.revision })) })).statusCode, 409)
  tests.push('default is unique and reordered list is shared with stale ordering rejected')
  const createId = '00000000-0000-4000-8000-000000000013'
  const payload = { id: createId, name: '新视图', kind: 'kanban', state: { groupField: '供应商名称' } }
  assert.equal((await request('POST', '', payload)).statusCode, 200)
  assert.equal((await request('POST', '', payload)).statusCode, 200)
  assert.equal((await request('GET')).json().views.length, 3)
  assert.equal((await request('POST', '', { ...payload, id: '00000000-0000-4000-8000-000000000014' })).statusCode, 409)
  assert.equal((await request('POST', '/import', { views: [] })).statusCode, 410)
  tests.push('creation is idempotent, duplicate name is rejected, legacy imports stay retired')
  assert.equal((await request('DELETE', '/' + createId, { revision: 1 })).statusCode, 200)
  rows = (await request('GET')).json().views
  assert.equal((await request('DELETE', '/' + id2, { revision: rows.find((row: { id: string }) => row.id === id2).revision })).statusCode, 200)
  rows = (await request('GET')).json().views
  assert.equal(rows[0].id, id1); assert.equal(rows[0].isDefault, true)
  assert.equal((await request('DELETE', '/' + id1, { revision: rows[0].revision })).statusCode, 400)
  assert.deepEqual((await client.query('SELECT id FROM data_workspace_views WHERE owner_union_id=$1 ORDER BY id', [retained])).rows.map((row) => row.id), ids)
  tests.push('deleting default selects another default and the last public view is protected')
  console.log(JSON.stringify({ passed: tests.length, tests, isolated: 'pg_temp tables, outer transaction rollback' }, null, 2))
} finally { await app.close(); await client.query('ROLLBACK'); await client.end() }
