import assert from 'node:assert/strict'
import test from 'node:test'
import { referenceColumnFilterType } from '../../shared/reference-field-types.js'
import { referenceColumnFilters, referenceSortExpression } from './quote-reference-filters.js'

test('supplier roster purchaser column is classified as select and filters by resolved user name or union_id', () => {
  assert.equal(referenceColumnFilterType('采购员'), 'select')
  assert.equal(referenceColumnFilterType('采购员', 'text'), 'select')

  const eq = referenceColumnFilters('供应商花名册', null, [{ field: '采购员', operator: 'equals', values: ['邝春丽'] }], 2)
  assert.match(eq.sql, /FROM users u WHERE u\.feishu_union_id =/)
  assert.match(eq.sql, /= ANY\(\$2::text\[\]\)/)
  assert.deepEqual(eq.values, [['邝春丽']])

  const contains = referenceColumnFilters('供应商花名册', null, [{ field: '采购员', operator: 'contains', values: ['春丽'] }], 2)
  assert.match(contains.sql, /ILIKE ANY\(\$2::text\[\]\)/)
  assert.deepEqual(contains.values, [['%春丽%']])

  const notEq = referenceColumnFilters('供应商花名册', null, [{ field: '采购员', operator: 'notEquals', values: ['邝春丽'] }], 2)
  assert.match(notEq.sql, /AND NOT \(/)
  assert.deepEqual(notEq.values, [['邝春丽']])

  const empty = referenceColumnFilters('供应商花名册', null, [{ field: '采购员', empty: 'empty' }], 2)
  assert.match(empty.sql, /AND NOT \(/)
  assert.deepEqual(empty.values, [])

  const sortExpr = referenceSortExpression('供应商花名册', null, '采购员')
  assert.ok(sortExpr && sortExpr.includes('FROM users u WHERE u.feishu_union_id ='))
})
