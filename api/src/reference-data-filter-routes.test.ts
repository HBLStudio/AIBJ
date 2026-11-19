import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client } from 'pg'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerReferenceDataRoutes } from './reference-data-routes.js'
import { listReferenceDataRecords } from './reference-data.js'

async function referenceFilterApp(query: (sql: string, params?: unknown[]) => Promise<unknown>) {
  const app = Fastify()
  await app.register(cookie)
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{
        union_id: 'on_filter_test', name: '筛选测试', avatar_url: null, user_id: null,
        acting_as_role: null, gray_enabled: false,
      }] }
      if (sql.includes('FROM users u LEFT JOIN data_table_grants')) return { rows: [
        { category: '链条表', permission: 'read', manager: false, roster_blocked: false },
        { category: '石头表', permission: 'read', manager: false, roster_blocked: false },
      ] }
      return query(sql, params)
    },
  } as unknown as Pool
  await registerReferenceDataRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'filter_test' }), pool)
  return app
}

function referenceFilterUrl(category: string, filters: unknown[], logic = 'and', page = 1) {
  return `/api/data/tables/${encodeURIComponent(category)}/records?${new URLSearchParams({
    columnFilters: JSON.stringify(filters), columnFilterLogic: logic, page: String(page), pageSize: '10',
  })}`
}

test('reference list route accepts explicit text conditions and binds them into count and list', async t => {
  const captured: Array<{ sql: string; params: unknown[] }> = []
  const app = await referenceFilterApp(async (sql, params = []) => {
    captured.push({ sql, params })
    const highestBind = Math.max(0, ...[...sql.matchAll(/\$(\d+)/g)].map(match => Number(match[1])))
    assert.equal(params.length, highestBind, 'every generated query must bind exactly its parameters')
    if (sql.includes('count(*)::int AS total')) return { rows: [{ total: 25 }] }
    return { rows: [] }
  })
  t.after(() => app.close())
  for (const logic of ['and', 'or']) {
    captured.length = 0
    const response = await app.inject({
      url: referenceFilterUrl('链条表', [
        { field: '金属材质', values: ['S925'], operator: 'equals' },
        { field: '链条名称', values: ['40车花十字链'], operator: 'contains' },
      ], logic, 2),
      headers: { cookie: 'filter_test=fixture' },
    })
    assert.equal(response.statusCode, 200, response.body)
    const count = captured.find(item => item.sql.includes('count(*)::int AS total'))!
    const list = captured.find(item => item.sql.includes('OFFSET'))!
    assert.deepEqual(list.params.slice(0, -2), count.params)
    assert.deepEqual(list.params.slice(-2), [10, 10])
    assert.ok(count.params.flat().includes('S925'))
    assert.ok(count.params.flat().includes('%40车花十字链%'))
    assert.equal(count.sql.includes(' OR '), logic === 'or')
    assert.equal(response.json().total, 25)
    assert.equal(response.json().page, 2)
  }
})

test('reference workspace filters execute against migrated PostgreSQL structures', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  t.after(() => client.end())
  // Copy the migrated structures, never invent columns or touch public business rows.
  await client.query('CREATE TEMP TABLE reference_records (LIKE public.reference_records INCLUDING ALL)')
  await client.query('CREATE TEMP TABLE users (LIKE public.users INCLUDING ALL)')
  const add = async (category: string, businessId: string, fields: Record<string, unknown>, deleted = false) => {
    await client.query(`INSERT INTO reference_records (category, business_id, payload, deleted_at)
      VALUES ($1, $2, $3::jsonb, CASE WHEN $4 THEN now() ELSE NULL END)`,
    [category, businessId, JSON.stringify({ fields }), deleted])
  }
  for (let index = 1; index <= 12; index++) {
    await add('链条表', `C-${String(index).padStart(3, '0')}`, {
      金属材质: index % 2 ? ['S925'] : 'S925',
      链条名称: index === 12 ? '40车花十字链加长' : '40车花十字链',
      '单位重量(g)': 0,
    })
  }
  await add('链条表', 'C-013', { 金属材质: ['S925'], 链条名称: '其他链条' })
  await add('链条表', 'C-014', { 金属材质: ['铜'], 链条名称: '40车花十字链' })
  await add('链条表', 'C-015', { 金属材质: ['S925银'], 链条名称: '40车花十字链' })
  await add('链条表', 'C-016', { 金属材质: ['0'], 链条名称: '0', '单位重量(g)': 0 })
  await add('链条表', 'C-017', { 金属材质: ['   '], 链条名称: '   ' })
  await add('链条表', 'C-018', {})
  await add('链条表', 'C-019', { 金属材质: ['铜'], 链条名称: '100%_\\环' })
  await add('链条表', 'C-020', { 金属材质: ['铜'], 链条名称: '100ab环', 链条标签: '0' })
  await add('链条表', 'C-deleted', { 金属材质: ['S925'], 链条名称: '40车花十字链' }, true)
  for (const [id, material, shape] of [
    ['S-001', '锆石', '圆形'], ['S-002', '锆石', '椭圆'], ['S-003', '天然钻', '圆形'],
  ]) await add('石头表', id!, { 石头材质: [material], 石头形状: [shape], 石头规格: '1.5' })
  await client.query("INSERT INTO users (feishu_union_id, name) VALUES ('on_fixture_creator', '筛选测试人员')")
  await client.query(`UPDATE reference_records SET created_by_union_id = 'on_fixture_creator',
    created_at = '2026-11-19T01:00:00Z', sync_status = 'pending' WHERE business_id = 'C-001'`)

  const app = await referenceFilterApp((sql, params) => client.query(sql, params))
  t.after(() => app.close())
  const get = async (category: string, filters: unknown[], logic = 'and', page = 1) => {
    const response = await app.inject({
      url: referenceFilterUrl(category, filters, logic, page),
      headers: { cookie: 'filter_test=fixture' },
    })
    assert.equal(response.statusCode, 200, response.body)
    return response.json<Awaited<ReturnType<typeof listReferenceDataRecords>>>()
  }
  const chain = [
    { field: '金属材质', values: ['S925'], operator: 'equals' },
    { field: '链条名称', values: ['40车花十字链'], operator: 'contains' },
  ]
  await t.test('screenshot AND, OR, count, candidates and second page share the active conditions', async () => {
    for (const [logic, total, tail] of [['and', 12, 2], ['or', 15, 5]] as const) {
      const first = await get('链条表', chain, logic)
      const second = await get('链条表', chain, logic, 2)
      assert.equal(first.total, total)
      assert.equal(second.total, total)
      assert.equal(first.records.length, 10)
      assert.equal(second.records.length, tail)
      assert.equal(new Set([...first.records, ...second.records].map(row => row.businessId)).size, total)
      assert.equal(first.hasMore, true)
      assert.equal(second.hasMore, false)
      const metals = first.filterFields.find(field => field.label === '金属材质')
      assert.deepEqual(metals?.options, logic === 'and' ? ['S925'] : ['S925', 'S925银', '铜'])
    }
  })
  await t.test('stone material and shape work together and restrict candidates consistently', async () => {
    const filters = [
      { field: '石头材质', values: ['锆石'], operator: 'equals' },
      { field: '石头形状', values: ['圆形'], operator: 'equals' },
    ]
    const and = await get('石头表', filters)
    assert.equal(and.total, 1)
    assert.deepEqual(and.records.map(row => row.businessId), ['S-001'])
    assert.deepEqual(and.filterFields.find(field => field.label === '石头形状')?.options, ['圆形'])
    assert.deepEqual(and.filterFields.find(field => field.label === '石头材质')?.options, ['锆石'])
    const or = await get('石头表', filters, 'or')
    assert.equal(or.total, 3)
  })
  await t.test('explicit text equality differs from contains while legacy conditions keep substring matching', async () => {
    assert.equal((await get('链条表', [{ field: '链条名称', values: ['40车花十字链'], operator: 'equals' }])).total, 13)
    assert.equal((await get('链条表', [{ field: '链条名称', values: ['40车花十字链'], operator: 'contains' }])).total, 14)
    assert.equal((await get('链条表', chain.map(({ operator: _operator, ...filter }) => filter))).total, 13)
    const legacy = await app.inject({
      url: `/api/data/tables/${encodeURIComponent('链条表')}/records?${new URLSearchParams({
        filterField: '链条名称', filterValue: '40车花十字链',
      })}`,
      headers: { cookie: 'filter_test=fixture' },
    })
    assert.equal(legacy.statusCode, 200, legacy.body)
    assert.equal(legacy.json().total, 14)
  })
  await t.test('zero and whitespace remain distinct, with literal wildcard input and text negation', async () => {
    for (const field of ['金属材质', '链条名称', '单位重量(g)']) {
      const zero = await get('链条表', [{ field, values: ['0'], operator: 'equals' }])
      assert.equal(zero.total, field === '单位重量(g)' ? 13 : 1)
    }
    const blank = await get('链条表', [{ field: '链条名称', values: [], empty: 'empty' }])
    assert.deepEqual(blank.records.map(row => row.businessId), ['C-017', 'C-018'])
    const arrayBlank = await get('链条表', [{ field: '金属材质', values: [], empty: 'empty' }])
    assert.deepEqual(arrayBlank.records.map(row => row.businessId), ['C-017', 'C-018'])
    assert.equal((await get('链条表', [{ field: '链条名称', values: ['%_\\'], operator: 'contains' }])).total, 1)
    const notEquals = await get('链条表', [{ field: '金属材质', values: ['S925'], operator: 'notEquals' }])
    assert.equal(notEquals.total, 7)
    const notContains = await get('链条表', [{ field: '链条名称', values: ['40车花十字链'], operator: 'notContains' }])
    assert.equal(notContains.total, 6)
    assert.equal((await get('链条表', [
      { field: '链条名称', values: ['40车花十字链'], operator: 'contains' },
      { field: '链条名称', values: ['加长'], operator: 'notContains' },
    ])).total, 13)
  })
  await t.test('the query layer itself handles explicit text equality without numeric casts', async () => {
    const result = await listReferenceDataRecords(client as unknown as Pool, '链条表', {
      columnFilters: [{ field: '金属材质', values: ['S925'], operator: 'equals' }],
    })
    assert.equal(result.total, 13)
  })
  await t.test('multiple choices, stored dynamic fields and audit conditions remain usable', async () => {
    assert.equal((await get('链条表', [{ field: '金属材质', values: ['S925', '铜'], operator: 'equals' }])).total, 16)
    assert.equal((await get('链条表', [{ field: '链条标签', values: ['0'], operator: 'equals' }])).total, 1)
    for (const [operator, value, total] of [
      ['equals', '筛选测试人员', 1], ['contains', '测试', 1],
      ['notEquals', '筛选测试人员', 19], ['notContains', '测试', 19],
    ]) assert.equal((await get('链条表', [{ field: '创建人', values: [value], operator }])).total, total)
    const date = await get('链条表', [
      { field: '创建人', values: ['测试'], operator: 'contains' },
      { field: '创建时间', values: ['2026-11-19'], operator: 'equals' },
    ])
    assert.equal(date.total, 1)
    const numeric = await get('链条表', [{ field: '单位重量(g)', values: ['0', '0'], operator: 'between' }])
    assert.equal(numeric.total, 13)
  })
  await t.test('search, sync status and duplicate conditions also constrain candidates and counts', async () => {
    const response = await app.inject({
      url: `${referenceFilterUrl('链条表', chain)}&${new URLSearchParams({
        search: '40车花十字链', syncStatus: 'pending',
      })}`,
      headers: { cookie: 'filter_test=fixture' },
    })
    assert.equal(response.statusCode, 200, response.body)
    const result = response.json<Awaited<ReturnType<typeof listReferenceDataRecords>>>()
    assert.equal(result.total, 1)
    assert.deepEqual(result.records.map(row => row.businessId), ['C-001'])
    assert.deepEqual(result.filterFields.find(field => field.label === '金属材质')?.options, ['S925'])
    const duplicates = await app.inject({
      url: `${referenceFilterUrl('链条表', [
        { field: '重复判断', values: [], empty: 'not_empty' }, chain[1],
      ])}&${new URLSearchParams({ duplicateKeyFields: JSON.stringify(['金属材质']) })}`,
      headers: { cookie: 'filter_test=fixture' },
    })
    assert.equal(duplicates.statusCode, 200, duplicates.body)
    const duplicateResult = duplicates.json<Awaited<ReturnType<typeof listReferenceDataRecords>>>()
    assert.equal(duplicateResult.total, 13)
    assert.deepEqual(duplicateResult.filterFields.find(field => field.label === '金属材质')?.options, ['S925', '铜'])
  })
})

test('reference route rejects unknown fields and invalid operators rather than dropping conditions', async t => {
  const app = await referenceFilterApp(async () => ({ rows: [] }))
  t.after(() => app.close())
  for (const filters of [
    [{ field: '不存在的筛选字段', values: ['S925'] }],
    [{ field: '金属材质', values: ['S925'], operator: 'greaterThan' }],
    [{ field: '金属材质', values: ['S925'], operator: 'execute' }],
  ]) {
    const response = await app.inject({
      url: referenceFilterUrl('链条表', filters),
      headers: { cookie: 'filter_test=fixture' },
    })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error, 'invalid_reference_column_filters')
  }
})
