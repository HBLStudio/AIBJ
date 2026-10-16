import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { listDescTimeIdKeysetSql, nextListTimeCursor, normalizeTimestamptzCursor, parseListTimeCursor, timestamptzCursorSql, withListKeyset } from './list-keyset.js'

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

test('quote labor and contract lists bind keyset params on a copy of values', () => {
  const quote = fs.readFileSync(new URL('./quote-list-routes.ts', import.meta.url), 'utf8')
  const labor = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(quote, /withQuoteListKeyset/)
  assert.match(quote, /timestamptzCursorSql\('q.created_at'\)/)
  assert.match(quote, /created_at_cursor/)
  assert.match(quote, /WHERE \$\{listWhere\}/)
  assert.match(quote, /FROM \(\s*SELECT[\s\S]*WHERE \$\{listWhere\}[\s\S]*LIMIT \$\$\{listValues\.length - 1\} OFFSET \$\$\{listValues\.length\}[\s\S]*\) q[\s\S]*LEFT JOIN users salesperson_user/)
  assert.match(quote, /LEFT JOIN users salesperson_user ON salesperson_user\.feishu_union_id = \$\{personUnionIdSql\('业务员'\)\}/)
  assert.match(quote, /LEFT JOIN users quoter_user ON quoter_user\.feishu_union_id = \$\{personUnionIdSql\('报价员'\)\}/)
  assert.match(quote, /FROM quotes q WHERE \$\{where\}`, values\)/)
  assert.doesNotMatch(quote, /OR u\.name/)
  assert.doesNotMatch(quote, /facet\.kind/)
  assert.doesNotMatch(quote, /ORDER BY name`,\s*values/)
  assert.doesNotMatch(quote, /resolveQuotePricing/)
  assert.doesNotMatch(quote, /listDescTimeIdKeysetSql\(\{[\s\S]*addValue: \(value\) => \{ values\.push/)
  assert.match(labor, /withListKeyset/)
  assert.match(labor, /WHERE \$\{keyedWhere\}/)
  assert.match(labor, /FROM \$\{laborFromSql\} WHERE \$\{listWhere\}`, values\)/)
  assert.match(labor, /FROM \$\{contractFromSql\} WHERE \$\{listWhere\}`, values\)/)
  assert.match(labor, /nullsLast: true/)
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
