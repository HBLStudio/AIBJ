import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { listDescTimeIdKeysetSql, nextListTimeCursor, normalizeTimestamptzCursor, parseListTimeCursor, timestamptzCursorSql, withListKeyset } from './list-keyset.js'
import { registerLaborListRoutes } from './labor-list-routes.js'

test('parseListTimeCursor requires both timestamp and uuid', () => {
  assert.equal(parseListTimeCursor(), null)
  assert.equal(parseListTimeCursor('2026-09-17T01:00:00.000Z'), null)
  assert.equal(parseListTimeCursor(undefined, '11111111-1111-4111-8111-111111111111'), null)
  assert.equal(parseListTimeCursor('not-a-date', '11111111-1111-4111-8111-111111111111'), null)
  assert.equal(parseListTimeCursor('2026-09-17T01:00:00.000Z', 'not-uuid'), null)
  assert.deepEqual(parseListTimeCursor('2026-09-17T01:00:00.000Z', '11111111-1111-4111-8111-111111111111'), {
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: '11111111-1111-4111-8111-111111111111',
  })
})

test('timestamptz cursors keep PostgreSQL microseconds instead of Date millisecond truncation', () => {
  assert.equal(timestamptzCursorSql('q.created_at'), 'to_char(q.created_at AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.US"Z"\')')
  assert.equal(normalizeTimestamptzCursor('2026-09-23T07:42:03.627750Z'), '2026-09-23T07:42:03.627750Z')
  assert.equal(normalizeTimestamptzCursor('2026-09-23 15:42:03.62775+08'), '2026-09-23T15:42:03.62775+08:00')
  assert.notEqual(new Date('2026-09-23T07:42:03.627750Z').toISOString(), '2026-09-23T07:42:03.627750Z')
  assert.deepEqual(parseListTimeCursor('2026-09-23T07:42:03.627750Z', '11111111-1111-4111-8111-111111111111'), {
    afterCreatedAt: '2026-09-23T07:42:03.627750Z',
    afterId: '11111111-1111-4111-8111-111111111111',
  })
  assert.deepEqual(nextListTimeCursor({
    lastTime: '2026-09-23T07:42:03.627750Z',
    lastId: '22222222-2222-4222-8222-222222222222',
    page: 1,
    pageSize: 10,
    total: 25,
    rowCount: 10,
  }), {
    afterCreatedAt: '2026-09-23T07:42:03.627750Z',
    afterId: '22222222-2222-4222-8222-222222222222',
  })
})

test('listDescTimeIdKeysetSql is empty without a cursor and binds timestamp plus id', () => {
  const values: string[] = []
  const addValue = (value: string) => {
    values.push(value)
    return `$${values.length}`
  }
  assert.equal(listDescTimeIdKeysetSql({ timeSql: 'q.created_at', idSql: 'q.id', cursor: null, addValue }), '')
  const sql = listDescTimeIdKeysetSql({
    timeSql: 'q.created_at',
    idSql: 'q.id',
    cursor: { afterCreatedAt: '2026-09-17T01:00:00.000Z', afterId: '11111111-1111-4111-8111-111111111111' },
    addValue,
  })
  assert.match(sql, /q\.created_at, q\.id/)
  assert.match(sql, /::timestamptz/)
  assert.match(sql, /::uuid/)
  assert.doesNotMatch(sql, /IS NULL/)
  assert.deepEqual(values, ['2026-09-17T01:00:00.000Z', '11111111-1111-4111-8111-111111111111'])
  const nullValues: string[] = []
  const nullSql = listDescTimeIdKeysetSql({
    timeSql: 'owner_confirmed_at',
    idSql: 'c.id',
    cursor: { afterCreatedAt: '2026-09-17T01:00:00.000Z', afterId: '11111111-1111-4111-8111-111111111111' },
    addValue: (value) => {
      nullValues.push(value)
      return `$${nullValues.length}`
    },
    nullsLast: true,
  })
  assert.match(nullSql, /owner_confirmed_at IS NOT NULL/)
  assert.match(nullSql, /OR owner_confirmed_at IS NULL/)
})

test('withListKeyset copies values so COUNT and facets keep the original binds', () => {
  const values = ['union-a', 'union-b']
  const cursor = { afterCreatedAt: '2026-09-17T01:00:00.000Z', afterId: '11111111-1111-4111-8111-111111111111' }
  const { listWhere, listValues } = withListKeyset({
    whereSql: 'q.deleted_at IS NULL AND (q.owner_id = $1 OR salesperson = $2)',
    values,
    cursor,
    timeSql: 'q.created_at',
    idSql: 'q.id',
  })
  assert.deepEqual(values, ['union-a', 'union-b'])
  assert.deepEqual(listValues, ['union-a', 'union-b', '2026-09-17T01:00:00.000Z', '11111111-1111-4111-8111-111111111111'])
  assert.match(listWhere, /\$3::timestamptz/)
  assert.match(listWhere, /\$4::uuid/)
  listValues.push(10, 0)
  assert.deepEqual(values, ['union-a', 'union-b'])
  const scopeValues = ['union-a']
  const withoutCursor = withListKeyset({
    whereSql: 'q.deleted_at IS NULL AND q.owner_id = $1',
    values: scopeValues,
    cursor: null,
    timeSql: 'q.created_at',
    idSql: 'q.id',
  })
  assert.equal(withoutCursor.listWhere, 'q.deleted_at IS NULL AND q.owner_id = $1')
  assert.deepEqual(withoutCursor.listValues, ['union-a'])
  withoutCursor.listValues.push(10)
  assert.deepEqual(scopeValues, ['union-a'])
})

test('labor and contract lists bind keyset params on a copy of values', async () => {
  const afterCreatedAt = '2026-09-17T01:00:00.123456Z'
  const afterId = '11111111-1111-4111-8111-111111111111'
  for (const { path, status, otherStatus } of [
    { path: '/api/labor-fee-confirmations', status: '审核通过', otherStatus: '报价处理' },
    { path: '/api/supplier-contracts', status: '已下发', otherStatus: '未下发' },
  ]) {
    const captured: Array<{ sql: string; params: unknown[] }> = []
    const pool = { query: async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params })
      const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
      assert.equal(params.length, indexes.length ? Math.max(...indexes) : 0, sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-admin', name: '管理员', user_id: 'admin-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes(' AS in_category')) return { rows: [
        { status, in_category: true, total: '23' },
        { status: otherStatus, in_category: true, total: '9' },
      ] }
      return { rows: [] }
    } } as never
    const app = Fastify()
    await app.register(cookie)
    await registerLaborListRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      for (const { keyset, ranked } of [{ keyset: false, ranked: false }, { keyset: true, ranked: false }, { keyset: false, ranked: true }]) {
        captured.length = 0
        const query = new URLSearchParams({
          status, page: '3', pageSize: '7',
          columnFilters: JSON.stringify([{ field: 'sku', values: ['ABC'] }]),
        })
        if (ranked) query.set('query', 'ring')
        if (keyset || ranked) {
          query.set('afterCreatedAt', afterCreatedAt)
          query.set('afterId', afterId)
        }
        const response = await app.inject({
          method: 'GET', url: `${path}?${query}`, headers: { cookie: 'test_session=session-test' },
        })
        assert.equal(response.statusCode, 200, response.body)
        assert.equal(response.json().total, 23)
        assert.equal(response.json().summary.total, 32)
        assert.deepEqual(response.json().summary.byStatus, { [status]: 23, [otherStatus]: 9 })
        const list = captured.find(({ sql }) => /^WITH paged_(?:labors|contracts) AS \(/.test(sql))
        const counts = captured.find(({ sql }) => sql.includes(' AS in_category'))
        assert.ok(list)
        assert.ok(counts)
        assert.deepEqual(list.params, ranked
          ? ['%ring%', '%ABC%', status, 'ring', 'ring%', '%ring%', 7, 14]
          : keyset ? ['%ABC%', status, afterCreatedAt, afterId, 7, 0] : ['%ABC%', status, 7, 14])
        assert.deepEqual(counts.params, ranked ? ['%ring%', '%ABC%'] : ['%ABC%'])
        assert.notEqual(list.params, counts.params)
        if (keyset) assert.match(list.sql, /\$3::timestamptz, \$4::uuid/)
        else assert.doesNotMatch(list.sql, /\$\d+::timestamptz/)
        assert.doesNotMatch(counts.sql, /\$\d+::timestamptz|\$\d+::uuid|\bLIMIT \$\d+|\bOFFSET \$\d+/)
      }
    } finally {
      await app.close()
    }
  }
})

test('nextListTimeCursor only appears when a full page has more rows', () => {
  const lastId = '22222222-2222-4222-8222-222222222222'
  assert.equal(nextListTimeCursor({ lastTime: '2026-09-17T02:00:00.000Z', lastId, page: 1, pageSize: 10, total: 10, rowCount: 10 }), null)
  assert.equal(nextListTimeCursor({ lastTime: '2026-09-17T02:00:00.000Z', lastId, page: 1, pageSize: 10, total: 25, rowCount: 9 }), null)
  assert.deepEqual(nextListTimeCursor({ lastTime: '2026-09-17T02:00:00.000Z', lastId, page: 1, pageSize: 10, total: 25, rowCount: 10 }), {
    afterCreatedAt: '2026-09-17T02:00:00.000Z',
    afterId: lastId,
  })
})
