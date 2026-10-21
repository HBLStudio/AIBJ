import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteUnsavedLabels } from './quoteUnsavedLabels.js'

test('lists readable labels for each kind of unsaved quote change without duplicates', () => {
  assert.deepEqual(quoteUnsavedLabels({
    productFields: ['material', 'description', 'description'],
    catalogSelection: true,
    pricingFields: ['银价', '报价数量'],
    detailGroups: ['珍珠费明细'],
    syncDraft: true,
  }), ['材质', '产品描述', 'SKU目录关联', '银价', '报价数量', '珍珠费明细', '同步报价明细'])
})

test('returns an empty list when there are no changes', () => {
  assert.deepEqual(quoteUnsavedLabels({}), [])
})
