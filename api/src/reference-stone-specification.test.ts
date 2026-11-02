import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveStoneSpecificationDimensions, STONE_SPECIFICATION_DIMENSION_FIELDS } from '../../shared/stone-specification.js'
import { formatReferenceFieldValue, isReferenceNumericField, referenceColumnFilterType } from '../../shared/reference-field-types.js'
import { isReferenceWritableField, toFeishuWriteFields } from '../../shared/reference-data-fields.js'
import { referenceColumnFilters } from './quote-reference-filters.js'
import { duplicateFieldExpression } from './reference-data-duplicate.js'
import { toPublicRecord, type ReferenceRecordRow } from './reference-data-shared.js'
import { stoneSpecificationDimensionTextSql } from './reference-stone-specification.js'

test('splits first three literal-star segments and keeps missing or non-numeric segments empty', () => {
  const cases: Array<[unknown, Array<number | null>]> = [
    ['1.5*3', [1.5, 3, null]],
    ['1.5*3*4', [1.5, 3, 4]],
    ['1.5', [1.5, null, null]],
    [' 1.125 * +.5 * -3.5 ', [1.125, 0.5, -3.5]],
    ['0**3', [0, null, 3]],
    ['*2*bad', [null, 2, null]],
    ['1e2*2mm*Infinity', [null, null, null]],
    ['0x10*1,000*NaN', [null, null, null]],
    ['1×2*3*4*5', [null, 3, 4]],
    [null, [null, null, null]],
    ['', [null, null, null]],
  ]
  for (const [source, expected] of cases) {
    assert.deepEqual(Object.values(deriveStoneSpecificationDimensions(source)), expected, String(source))
  }
})

test('stone dimensions are numeric and read-only without rounding source precision', () => {
  for (const field of STONE_SPECIFICATION_DIMENSION_FIELDS) {
    assert.equal(isReferenceNumericField(field), true)
    assert.equal(referenceColumnFilterType(field), 'number')
    assert.equal(isReferenceWritableField(field, '石头表', 'create'), false)
    assert.equal(isReferenceWritableField(field, '石头表', 'update'), false)
    assert.equal(formatReferenceFieldValue(field, '1.125'), '1.125')
    assert.equal(formatReferenceFieldValue(field, 'abc'), '')
    assert.equal(formatReferenceFieldValue(field, '  '), '')
  }
  assert.deepEqual(toFeishuWriteFields('石头表', { 石头规格: '1*2', 石头规格长: 99 }), { 规格: '1*2' })
  assert.deepEqual(toFeishuWriteFields('石头表', { 石头规格: '1*2', 石头规格长: 99 }, { 规格: 'text', 石头规格长: 'number' }), { 规格: '1*2' })
})

test('record projection derives from the visible specification without mutating its stored payload', () => {
  const row = { category: '石头表', payload: { fields: { 规格: '9*9', 石头规格: ['1.5*bad*3'], 石头规格长: 99 } } } as unknown as ReferenceRecordRow
  const original = structuredClone(row.payload)
  const record = toPublicRecord(row)
  assert.equal(record.values.石头规格长, '1.5')
  assert.equal(record.values.石头规格宽, '')
  assert.equal(record.values.石头规格高, '3')
  assert.deepEqual(row.payload, original)
})

test('derived numeric filters use contiguous parameters and computed empty cells', () => {
  const filter = referenceColumnFilters('石头表', null, [
    { field: '石头规格长', values: ['1', '2'], operator: 'between' },
    { field: '石头规格宽', values: ['3'], operator: 'greaterThan' },
    { field: '石头规格高', values: [], empty: 'empty' },
  ], 4)
  assert.deepEqual(filter.values, ['1', '2', '3'])
  assert.ok(filter.sql.includes('BETWEEN $4::numeric AND $5::numeric'))
  assert.ok(filter.sql.includes('> $6::numeric'))
  assert.match(filter.sql, /split_part/)
  assert.match(filter.sql, /IS NULL/)
  assert.equal(stoneSpecificationDimensionTextSql('石头规格'), null)
  assert.ok(duplicateFieldExpression('石头表', '石头规格长', 'reference').includes('reference.payload'))
  assert.ok(duplicateFieldExpression('石头表', '石头规格长').includes('trim_scale'))
})
