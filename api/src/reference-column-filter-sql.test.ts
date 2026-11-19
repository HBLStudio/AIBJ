import assert from 'node:assert/strict'
import test from 'node:test'
import { referenceColumnFilterSql } from './reference-column-filter-sql.js'

test('groups business and audit reference filters together for OR logic', () => {
  const result = referenceColumnFilterSql(
    '珍珠费表',
    null,
    [
      { field: '商品名', values: ['珍珠'] },
      { field: '创建人', values: ['黄彬琳'] },
    ],
    2,
    'FALSE',
    'or',
  )

  assert.match(result.sql, /^\s*AND \(.+ OR .+\)$/)
  assert.equal(result.values.length, 3)
  assert.deepEqual(result.values[0], ['商品名', '珍珠商品名'])
  assert.deepEqual(result.values[2], ['黄彬琳'])
})
