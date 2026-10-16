import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyReferenceAuditValues,
  formatReferenceAuditDateTime,
  loadReferenceAuditFilterFields,
  payloadColumnFilters,
  referenceAuditColumnFilters,
  referenceAuditSortClause,
} from './reference-data-audit.js'

test('formats audit timestamps in Beijing time', () => {
  assert.equal(formatReferenceAuditDateTime('2026-09-15T04:00:00.000Z'), '2026-09-15 12:00:00')
  assert.equal(formatReferenceAuditDateTime(null), '')
})

test('fills display values from union id names', () => {
  const values: Record<string, string> = { 款式: '发夹' }
  applyReferenceAuditValues(values, {
    created_at: '2026-09-15T04:00:00.000Z',
    created_by_union_id: 'on_a',
    updated_at: '2026-09-15T05:00:00.000Z',
    updated_by_union_id: 'on_b',
  }, new Map([['on_a', '甲'], ['on_b', '乙']]))
  assert.equal(values.款式, '发夹')
  assert.equal(values.创建人, '甲')
  assert.equal(values.最后修改人, '乙')
  assert.equal(values.创建时间, '2026-09-15 12:00:00')
  assert.equal(values.最后修改时间, '2026-09-15 13:00:00')
})

test('audit sort and filters use local columns instead of payload fields', () => {
  assert.match(referenceAuditSortClause('创建时间', 'desc') ?? '', /created_at DESC/)
  assert.match(referenceAuditSortClause('最后修改人', 'asc') ?? '', /updated_by_union_id/)
  assert.equal(referenceAuditSortClause('款式', 'asc'), null)
  const filters = referenceAuditColumnFilters([
    { field: '创建人', values: ['甲'] },
    { field: '款式', values: ['发夹'] },
  ], 2)
  assert.match(filters.sql, /created_by_union_id/)
  assert.doesNotMatch(filters.sql, /ILIKE/)
  assert.doesNotMatch(filters.sql, /payload/)
  assert.deepEqual(filters.values, [['甲']])
  const dates = referenceAuditColumnFilters([
    { field: '最后修改时间', values: ['2026-09-01'], operator: 'onOrAfter' },
  ], 2)
  assert.match(dates.sql, /updated_at AT TIME ZONE 'Asia\/Shanghai'/)
  assert.match(dates.sql, /::date >= \$2::date/)
  assert.deepEqual(dates.values, ['2026-09-01'])
  assert.deepEqual(
    payloadColumnFilters([
      { field: '创建人', values: ['甲'] },
      { field: '重复判断', values: [], empty: 'not_empty' },
      { field: '款式', values: ['发夹'] },
    ]).map((item) => item.field),
    ['款式'],
  )
})

function highestPlaceholder(sql: string) {
  return Math.max(0, ...[...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1])))
}

test('audit filter fields expose person names and date types', async () => {
  let creatorSql = ''
  let creatorValues: unknown[] = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('created_by_union_id')) {
        creatorSql = sql
        creatorValues = values ?? []
        return { rows: [{ options: ['甲'] }] }
      }
      if (sql.includes('updated_by_union_id')) return { rows: [{ options: ['乙'] }] }
      return { rows: [] }
    },
  }
  assert.deepEqual(
    await loadReferenceAuditFilterFields(pool, '石头表', ['创建人', '创建时间', '最后修改人', '最后修改时间']),
    [
      { label: '创建人', type: 'select', options: ['甲'] },
      { label: '创建时间', type: 'date', options: [] },
      { label: '最后修改人', type: 'select', options: ['乙'] },
      { label: '最后修改时间', type: 'date', options: [] },
    ],
  )
  assert.match(creatorSql, /\$2::text\[\]/)
  assert.equal(creatorValues.length, highestPlaceholder(creatorSql))
  assert.deepEqual(creatorValues, ['石头表', []])
})

test('person option queries apply prior person filters by exact name', async () => {
  let modifierSql = ''
  let modifierValues: unknown[] = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('updated_by_union_id')) {
        modifierSql = sql
        modifierValues = values ?? []
        return { rows: [{ options: ['乙'] }] }
      }
      if (sql.includes('created_by_union_id')) return { rows: [{ options: ['甲'] }] }
      return { rows: [] }
    },
  }
  await loadReferenceAuditFilterFields(pool, '石头表', ['创建人', '最后修改人'], '', [], [
    { field: '创建人', values: ['甲'] },
    { field: '最后修改人', values: ['乙'] },
  ])
  assert.match(modifierSql, /created_by_union_id/)
  assert.match(modifierSql, /\$2::text\[\]/)
  assert.doesNotMatch(modifierSql, /ILIKE/)
  assert.equal(modifierValues.length, highestPlaceholder(modifierSql))
  assert.deepEqual(modifierValues.slice(2), [['甲']])
})

test('person option queries keep $2 occupied when search sql starts at $3', async () => {
  let capturedSql = ''
  let capturedValues: unknown[] = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      capturedSql = sql
      capturedValues = values ?? []
      return { rows: [{ options: ['甲'] }] }
    },
  }
  await loadReferenceAuditFilterFields(pool, '石头表', ['创建人'], '\n         AND payload::text ILIKE $3', ['锆石'])
  assert.match(capturedSql, /\$2::text\[\]/)
  assert.match(capturedSql, /ILIKE \$3/)
  assert.equal(capturedValues.length, highestPlaceholder(capturedSql))
  assert.deepEqual(capturedValues, ['石头表', [], '锆石'])
})
