import assert from 'node:assert/strict'
import test from 'node:test'
import { DATA_WORKSPACE_DUPLICATE_COLUMN } from '../../shared/data-workspace-duplicate.js'
import {
  duplicateColumnFilters,
  duplicateFieldExpression,
  referenceDuplicateJoin,
  referenceDuplicateKeySql,
} from './reference-data-duplicate.js'

test('duplicate key sql concatenates selected fields and skips all-empty groups', () => {
  const key = referenceDuplicateKeySql('石头表', ['石头材质', '石头规格'])
  assert.ok(key)
  assert.match(key.sql, /CHR\(31\)/)
  assert.match(key.emptySql, /AND/)
  const join = referenceDuplicateJoin('石头表', ['石头材质'])
  assert.match(join.cte, /WITH duplicate_keys AS/)
  assert.match(join.cte, /HAVING count\(\*\) > 1/)
  assert.match(join.join, /LEFT JOIN duplicate_keys/)
  assert.equal(join.isDuplicateSql, 'dk.dup_key IS NOT NULL')
  assert.equal(referenceDuplicateJoin('石头表', []).cte, '')
  assert.equal(referenceDuplicateJoin('石头表', ['图片']).cte, '')
  assert.match(duplicateColumnFilters([{ field: DATA_WORKSPACE_DUPLICATE_COLUMN, empty: 'not_empty' }], 'dk.dup_key IS NOT NULL'), /AND dk\.dup_key IS NOT NULL/)
  assert.match(duplicateColumnFilters([{ field: DATA_WORKSPACE_DUPLICATE_COLUMN, empty: 'empty' }], 'dk.dup_key IS NOT NULL'), /AND NOT \(dk\.dup_key IS NOT NULL\)/)
  assert.equal(duplicateColumnFilters([], 'dk.dup_key IS NOT NULL'), '')
})

test('duplicate key expressions use business id and audit display values', () => {
  assert.match(duplicateFieldExpression('石头表', '石头ID'), /business_id/)
  assert.match(duplicateFieldExpression('石头表', '创建人'), /created_by_union_id/)
  assert.match(duplicateFieldExpression('石头表', '最后修改时间'), /Asia\/Shanghai/)
  assert.match(duplicateFieldExpression('石头表', '石头材质'), /石头材质/)
})
