import assert from 'node:assert/strict'
import test from 'node:test'
import { columnFilterSqlConditions, joinColumnFilterSqlConditions, loadSelectColumnFilterFields, parseColumnFilters, parseColumnSortRules, fieldTypesFromExpressions } from './list-column-filters.js'
import { quoteColumnFilterExpressions } from './quote-list-query.js'
import { laborColumnFilterExpressions, contractColumnFilterExpressions } from './labor-list-query.js'
import { productionColumnFilterExpressions } from './production-order-list-query.js'

test('date empty filters work across workspace date columns without accepting conflicting dates', () => {
  for (const expressions of [productionColumnFilterExpressions, quoteColumnFilterExpressions, laborColumnFilterExpressions, contractColumnFilterExpressions]) {
    for (const [field, spec] of Object.entries(expressions)) {
      if (spec.type !== 'date') continue
      for (const empty of ['empty', 'not_empty'] as const) {
        const input = [{ field, values: [], empty }]
        const parsed = parseColumnFilters(JSON.stringify(input), fieldTypesFromExpressions(expressions))
        assert.deepEqual(parsed, input, `${field}: ${empty}`)
        assert.deepEqual(columnFilterSqlConditions(parsed!, expressions, () => { throw new Error('empty date has no bound') }),
          [empty === 'empty' ? `NOT (${spec.expression} IS NOT NULL)` : `${spec.expression} IS NOT NULL`])
        for (const extra of [{ values: ['2026-11-12'] }, { operator: 'equals' }, { operator: 'between' }]) {
          assert.equal(parseColumnFilters(JSON.stringify([{ ...input[0], ...extra }]), fieldTypesFromExpressions(expressions)), null)
        }
      }
    }
  }
})

test('builds dual-select SQL for equals, contains, notEquals, and notContains', () => {
  const values: Array<string | string[]> = []
  const addValue = (value: string | string[]) => {
    values.push(value)
    return `$${values.length}`
  }
  const equalsSql = columnFilterSqlConditions(
    [{ field: 'materialStyle', values: ['S925', '10K'], secondaryValues: ['戒指'] }],
    quoteColumnFilterExpressions,
    addValue,
  )
  assert.equal(equalsSql.length, 1)
  assert.match(equalsSql[0]!, / = ANY\(\$1::text\[\]\) AND /)
  assert.match(equalsSql[0]!, / = ANY\(\$2::text\[\]\)/)
  assert.deepEqual(values, [['S925', '10K'], ['戒指']])

  const contractValues: Array<string | string[]> = []
  const addContractValue = (value: string | string[]) => {
    contractValues.push(value)
    return `$${contractValues.length}`
  }
  const parsed = parseColumnFilters(JSON.stringify([
    { field: 'materialStyle', values: ['9K'], secondaryValues: ['套链（链条+吊坠）', '素链-项链'], operator: 'contains' },
    { field: 'materialStyle', values: ['S925'], operator: 'notContains' },
    { field: 'materialStyle', values: ['18K'], secondaryValues: ['戒指'], operator: 'notEquals' },
  ]), fieldTypesFromExpressions(contractColumnFilterExpressions))
  assert.equal(parsed?.length, 3)
  const sql = columnFilterSqlConditions(parsed!, contractColumnFilterExpressions, addContractValue)
  assert.match(sql[0]!, / ILIKE \$1 AND .* ILIKE ANY\(\$2::text\[\]\)/s)
  assert.match(sql[1]!, /^NOT \(.* ILIKE \$3\)$/s)
  assert.match(sql[2]!, /^NOT \(.* = ANY\(\$4::text\[\]\) AND .* = ANY\(\$5::text\[\]\)\)$/s)
  assert.deepEqual(contractValues, [['%9K%'][0]!, ['%套链（链条+吊坠）%', '%素链-项链%'], '%S925%', ['18K'], ['戒指']])
})

test('joins column filter conditions with explicit OR logic as one grouped predicate', () => {
  const expressions = {
    status: { expression: 'status', type: 'select' as const, options: ['待处理', '已完成'] },
    sku: { expression: 'sku', type: 'text' as const },
  }
  const values: unknown[] = []
  const addValue = (value: string | string[]) => {
    values.push(value)
    return `$${values.length}`
  }
  const condition = joinColumnFilterSqlConditions(
    [{ field: 'status', values: ['已完成'] }, { field: 'sku', values: ['ABC'] }],
    expressions,
    addValue,
    'or',
  )
  assert.equal(condition.length, 1)
  assert.match(condition[0]!, /^\(.+ OR .+\)$/)
  assert.deepEqual(values, [['已完成'], '%ABC%'])
})

test('supports multidimensional table operators for text and select fields', () => {
  const expressions = {
    status: { expression: 'status', type: 'select' as const },
    sku: { expression: 'sku', type: 'text' as const },
  }
  const fieldTypes = fieldTypesFromExpressions(expressions)
  const parsed = parseColumnFilters(JSON.stringify([
    { field: 'status', values: ['待处理'], operator: 'notEquals' },
    { field: 'sku', values: ['ABC'], operator: 'notContains' },
  ]), fieldTypes)
  assert.deepEqual(parsed, [
    { field: 'status', values: ['待处理'], operator: 'notEquals' },
    { field: 'sku', values: ['ABC'], operator: 'notContains' },
  ])
  const values: Array<string | string[]> = []
  const sql = columnFilterSqlConditions(parsed!, expressions, (value) => {
    values.push(value)
    return `$${values.length}`
  })
  assert.match(sql[0]!, /NOT \(/)
  assert.match(sql[1]!, /NOT \(/)
  assert.deepEqual(values, [['待处理'], '%ABC%'])
})

test('parses multiple sort rules and preserves their priority', () => {
  const expressions = { createdAt: 'created_at', sku: 'sku', status: 'status' }
  assert.deepEqual(
    parseColumnSortRules(
      JSON.stringify([
        { field: 'createdAt', direction: 'desc' },
        { field: 'sku', direction: 'asc' },
      ]),
      undefined,
      undefined,
      expressions,
      3,
    ),
    [
      { field: 'createdAt', direction: 'desc' },
      { field: 'sku', direction: 'asc' },
    ],
  )
  assert.deepEqual(parseColumnSortRules(undefined, 'status', 'asc', expressions, 3), [
    { field: 'status', direction: 'asc' },
  ])
  assert.equal(parseColumnSortRules(JSON.stringify([{ field: 'sku', direction: 'asc' }, { field: 'sku', direction: 'desc' }]), undefined, undefined, expressions, 3), null)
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

test('dynamic select options use the predicate-specific from clause', async () => {
  const queries: string[] = []
  await loadSelectColumnFilterFields({
    query: async (sql: string) => { queries.push(sql); return { rows: [] } },
  }, {
    fromSql: 'production_orders po LEFT JOIN quotes q ON q.id = po.quote_id',
    fromSqlFor: (predicate) => predicate.includes('q.') ? 'production_orders po LEFT JOIN quotes q ON q.id = po.quote_id' : 'production_orders po',
    expressions: { supplier: { expression: "po.payload->>'supplier'", type: 'select' } },
    columnFilters: [],
    baseConditions: ['po.deleted_at IS NULL'],
    baseValues: [],
  })
  assert.equal(queries.length, 1)
  assert.match(queries[0]!, /FROM production_orders po\s/)
  assert.doesNotMatch(queries[0]!, /LEFT JOIN quotes q/)
})

test('treats an exhaustive nonempty status filter containing every option as no filter', () => {
  const options = quoteColumnFilterExpressions.orderStatus.options ?? []
  const sql = columnFilterSqlConditions(
    [{ field: 'orderStatus', values: [...options] }],
    quoteColumnFilterExpressions,
    () => { throw new Error('all-options filter should not bind a value') },
  )

  assert.deepEqual(sql, ['TRUE'])
})

test('quote material, style, recognition, and order status filters expose fixed options', async () => {
  const queries: string[] = []
  const fields = await loadSelectColumnFilterFields({
    query: async (sql: string) => { queries.push(sql); return { rows: [] } },
  }, {
    fromSql: 'quotes q',
    expressions: quoteColumnFilterExpressions,
    columnFilters: [],
    baseConditions: ['q.deleted_at IS NULL'],
    baseValues: [],
  })
  for (const field of ['material', 'style', 'recognitionStatus', 'orderStatus']) {
    assert.ok((fields.find((entry) => entry.field === field)?.options.length ?? 0) > 0, `${field} should have fixed options`)
  }
  assert.equal(queries.some((sql) => /材质|款式|识别状态|expensive_order_status/.test(sql)), false)
})

test('all business workspace select filters use fixed enums or role-based user master data', () => {
  for (const expressions of [quoteColumnFilterExpressions, laborColumnFilterExpressions, contractColumnFilterExpressions, productionColumnFilterExpressions]) {
    for (const [name, field] of Object.entries(expressions)) {
      if (field.type !== 'select') continue
      const productionSupplier = expressions === productionColumnFilterExpressions && name === 'supplier'
      assert.ok(('options' in field && field.options.length > 0) || ('optionRoles' in field && field.optionRoles.length > 0) || productionSupplier, `${name} must have a defined candidate source`)
    }
  }
})

test('people candidates come from active user roles independently of current list filters', async () => {
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const fields = await loadSelectColumnFilterFields({
    query: async (sql: string, values: unknown[]) => { queries.push({ sql, values }); return { rows: [] } },
  }, {
    fromSql: 'quotes q',
    expressions: { salesperson: quoteColumnFilterExpressions.salesperson },
    columnFilters: [],
    baseConditions: ['q.status = $1'],
    baseValues: ['approved'],
  })
  assert.deepEqual(fields, [{ field: 'salesperson', type: 'select', options: [] }])
  assert.equal(queries.length, 1)
  assert.match(queries[0]!.sql, /FROM users u/)
  assert.match(queries[0]!.sql, /u.is_active = true/)
  assert.doesNotMatch(queries[0]!.sql, /FROM quotes|q.status|LIMIT 200/)
  assert.deepEqual(queries[0]!.values, [['sales', 'super_admin']])
})

test('loads several personnel filters once and preserves role membership, SQL order and name deduplication', async () => {
  let calls = 0
  const fields = await loadSelectColumnFilterFields({
    query: async <T extends Record<string, unknown>>(sql: string, values: unknown[]) => {
      calls++
      assert.match(sql, /ORDER BY value/)
      assert.deepEqual(values, [['sales', 'super_admin', 'quoter']])
      return { rows: [
        { value: '乙', role_codes: ['sales', 'quoter'] },
        { value: '甲', role_codes: ['quoter'] },
        { value: '甲', role_codes: ['super_admin'] },
      ] as unknown as T[] }
    },
  }, {
    fromSql: 'quotes q',
    expressions: {
      salesperson: { expression: 'sales.name', type: 'select', optionRoles: ['sales', 'super_admin'] },
      quoter: { expression: 'quoter.name', type: 'select', optionRoles: ['quoter', 'super_admin'] },
    },
    columnFilters: [], baseConditions: ['q.status = $1'], baseValues: ['approved'],
  })
  assert.equal(calls, 1)
  assert.deepEqual(fields.map(field => field.options), [['乙', '甲'], ['乙', '甲']])
})

test('keeps static select filters active when only some options are selected', () => {
  const values: string[][] = []
  const sql = columnFilterSqlConditions(
    [{ field: 'orderStatus', values: ['未下发供应商', '已下发供应商'] }],
    quoteColumnFilterExpressions,
    (value) => { values.push(value as string[]); return '$1' },
  )

  assert.equal(sql[0], quoteColumnFilterExpressions.orderStatus.selectFilterSql('$1'))
  assert.deepEqual(values, [['未下发供应商', '已下发供应商']])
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

test('order status empty filters use the known nonempty default without related lookups', () => {
  assert.deepEqual(columnFilterSqlConditions([{ field: 'orderStatus', values: [], empty: 'empty' }], quoteColumnFilterExpressions, () => '$1'), ['NOT (TRUE)'])
  assert.deepEqual(columnFilterSqlConditions([{ field: 'orderStatus', values: [], empty: 'not_empty' }], quoteColumnFilterExpressions, () => '$1'), ['TRUE'])
})

test('selecting all fixed candidates still excludes blank or noncanonical stored values', () => {
  for (const name of ['material', 'style', 'recognitionStatus'] as const) {
    const field = quoteColumnFilterExpressions[name]
    const values: Array<string | string[]> = []
    const sql = columnFilterSqlConditions([{ field: name, values: [...field.options] }], quoteColumnFilterExpressions, (value) => {
      values.push(value)
      return '$1'
    })
    assert.deepEqual(sql, [`${field.expression} = ANY($1::text[])`])
    assert.deepEqual(values, [[...field.options]])
  }
})
