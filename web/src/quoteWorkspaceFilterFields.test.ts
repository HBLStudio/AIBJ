import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteColumnFilterExpressions, quoteSortExpressions } from '../../api/src/quote-list-query'
import { quoteWorkspaceFieldOptions, quoteWorkspaceFilterMeta } from './quoteWorkspaceFilterFields'

function actualMeta() {
  return quoteWorkspaceFilterMeta(Object.entries(quoteColumnFilterExpressions).map(([field, expression]) => ({
    field, type: expression.type, options: [],
  })))
}

test('every actual quote filter has a registered business label, including legacy fields', () => {
  const options = quoteWorkspaceFieldOptions(actualMeta())
  assert.deepEqual(options.map((item) => item.field).sort(), Object.keys(quoteColumnFilterExpressions).sort())
  for (const option of options) assert.ok(/[\u4e00-\u9fff]|^SKU$/.test(option.label), `${option.field} is missing a business label`)
  assert.equal(options.find((item) => item.field === 'amount')?.label, '报价金额')
  assert.equal(options.find((item) => item.field === 'recognitionStatus')?.label, '识别状态')
  assert.deepEqual(options.filter((item) => item.selectable === false).map((item) => [item.field, item.label]), [
    ['style', '款式'], ['material', '材质'],
  ])
  assert.notEqual(options.find((item) => item.field === 'materialStyle')?.selectable, false)
})

test('every offered quote sort is accepted by the actual query, including order and recognition status', () => {
  const options = quoteWorkspaceFieldOptions(actualMeta())
  const expected = Object.keys(quoteSortExpressions)
  assert.deepEqual(options.map((item) => item.field).sort(), expected.sort())
})

test('an unknown response field never becomes a visible quote filter or sort', () => {
  const meta = actualMeta()
  meta.set('unmappedInternalField', { field: 'unmappedInternalField', type: 'text', options: [] })
  assert.equal(quoteWorkspaceFieldOptions(meta).some((item) => item.field === 'unmappedInternalField'), false)
})
