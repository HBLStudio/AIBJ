import assert from 'node:assert/strict'
import test from 'node:test'
import { productionSupplierDetailsMissing } from './production-supplier-details.js'

test('supplier order details require a supported type and a saved nonnegative quantity', () => {
  for (const orderType of [null, '', '其他']) assert.equal(productionSupplierDetailsMissing(orderType, { orderQuantity: 0 }), true)
  for (const orderQuantity of [undefined, null, '', ' ', true, [], -1, '-1', Infinity, NaN, 'abc']) {
    assert.equal(productionSupplierDetailsMissing('样品', { orderQuantity }), true, String(orderQuantity))
  }
  for (const orderQuantity of [0, '0', 10, ' 10 ', 1.5]) assert.equal(productionSupplierDetailsMissing('样品', { orderQuantity }), false)
})

test('deferred order choices require product-image choice and bulk mold choice without requiring CAD confirmation', () => {
  assert.equal(productionSupplierDetailsMissing('大货', { orderQuantity: 0, workflowChoicesDeferred: true }), true)
  for (const needsMold of [true, false]) {
    assert.equal(productionSupplierDetailsMissing('大货', { orderQuantity: 0, workflowChoicesDeferred: true, needsProductImages: true, needsMold }), false)
  }
  assert.equal(productionSupplierDetailsMissing('样品', { orderQuantity: 0, workflowChoicesDeferred: true, needsProductImages: false }), false)
  assert.equal(productionSupplierDetailsMissing('大货', { orderQuantity: 0 }), false)
})
