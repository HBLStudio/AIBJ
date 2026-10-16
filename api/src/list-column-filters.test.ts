import assert from 'node:assert/strict'
import test from 'node:test'
import { columnFilterSqlConditions, loadSelectColumnFilterFields } from './list-column-filters.js'
import { quoteColumnFilterExpressions } from './quote-list-query.js'

test('builds dual-select SQL as AND of material and style lists', () => {
  const values: Array<string | string[]> = []
  const addValue = (value: string | string[]) => {
    values.push(value)
    return `$${values.length}`
  }
  const sql = columnFilterSqlConditions(
    [{ field: 'materialStyle', values: ['S925', '10K'], secondaryValues: ['戒指'] }],
    quoteColumnFilterExpressions,
    addValue,
  )
  assert.equal(sql.length, 1)
  assert.match(sql[0]!, / = ANY\(\$1::text\[\]\) AND /)
  assert.match(sql[0]!, / = ANY\(\$2::text\[\]\)/)
  assert.deepEqual(values, [['S925', '10K'], ['戒指']])
})

test('treats dual-select empty as both material and style blank', () => {
  const sql = columnFilterSqlConditions(
    [{ field: 'materialStyle', values: [], empty: 'empty' }],
    quoteColumnFilterExpressions,
    () => '$x',
  )
  assert.equal(sql.length, 1)
  assert.match(sql[0]!, /^NOT \(/)
  assert.match(sql[0]!, / OR /)
  assert.match(sql[0]!, /材质/)
  assert.match(sql[0]!, /款式/)
})

test('treats dual-select not_empty as either material or style filled', () => {
  const sql = columnFilterSqlConditions(
    [{ field: 'materialStyle', values: [], empty: 'not_empty' }],
    quoteColumnFilterExpressions,
    () => '$x',
  )
  assert.equal(sql.length, 1)
  assert.match(sql[0]!, /^\(/)
  assert.match(sql[0]!, / OR /)
})

test('skips DISTINCT when a select column already has static options', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      return { rows: [{ value: '戒指' }] }
    },
  }
  const fields = await loadSelectColumnFilterFields(pool, {
    fromSql: 'quotes q',
    expressions: {
      orderStatus: { expression: 'expensive_order_status', type: 'select', options: ['未下发', '已下发'] },
      style: { expression: 'style_col', type: 'select' },
    },
    columnFilters: [],
    baseConditions: ['q.deleted_at IS NULL'],
    baseValues: [],
  })
  assert.deepEqual(fields.find((field) => field.field === 'orderStatus'), {
    field: 'orderStatus',
    type: 'select',
    options: ['未下发', '已下发'],
  })
  assert.equal(queries.some((sql) => sql.includes('expensive_order_status')), false)
  assert.equal(queries.some((sql) => sql.includes('style_col')), true)
})

test('treats a static select filter containing every option as no filter', () => {
  const sql = columnFilterSqlConditions(
    [{ field: 'orderStatus', values: ['未下发', '已下发', '已变更', '已撤回'] }],
    quoteColumnFilterExpressions,
    () => { throw new Error('all-options filter should not bind a value') },
  )

  assert.deepEqual(sql, ['TRUE'])
})

test('keeps static select filters active when only some options are selected', () => {
  const values: string[][] = []
  const sql = columnFilterSqlConditions(
    [{ field: 'orderStatus', values: ['未下发', '已下发'] }],
    quoteColumnFilterExpressions,
    (value) => { values.push(value as string[]); return '$1' },
  )

  assert.equal(sql[0], `${quoteColumnFilterExpressions.orderStatus.expression} = ANY($1::text[])`)
  assert.deepEqual(values, [['未下发', '已下发']])
})

test('limits concurrent select option queries', async () => {
  let activeQueries = 0
  let maxActiveQueries = 0
  const pool = {
    query: async (sql: string) => {
      activeQueries += 1
      maxActiveQueries = Math.max(maxActiveQueries, activeQueries)
      await new Promise((resolve) => setTimeout(resolve, 5))
      activeQueries -= 1
      return { rows: [{ value: sql }] }
    },
  }
  const expressions = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [
    `field${index}`,
    { expression: `field${index}`, type: 'select' as const },
  ]))

  const fields = await loadSelectColumnFilterFields(pool, {
    fromSql: 'quotes q',
    expressions,
    columnFilters: [],
    baseConditions: ['q.deleted_at IS NULL'],
    baseValues: [],
  })

  assert.equal(fields.length, 8)
  assert.equal(maxActiveQueries, 3)
})
