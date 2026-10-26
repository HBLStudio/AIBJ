import assert from 'node:assert/strict'
import test from 'node:test'
import { productionListExtraPayloadSql, productionListExtraValues } from './production-order-list-extra-fields.js'
import { productionListAttachmentFields, productionListBooleanFields, productionListNumberFields, productionListRestrictedFields, productionListTextFields } from '../../shared/production-list-fields.js'

test('empty or malformed list payloads yield null scalar values and empty attachment arrays', () => {
  for (const payload of [null, undefined, [], '', 1, false]) {
    const result = productionListExtraValues('order-1', payload, true)
    for (const field of [...productionListTextFields, ...productionListNumberFields, ...productionListBooleanFields]) assert.equal(result[field], null, field)
    for (const field of productionListAttachmentFields) assert.deepEqual(result[field], [], field)
  }
})

test('list mapping preserves valid zero and boolean values without inventing missing historical data', () => {
  const result = productionListExtraValues('order-1', { orderQuantity: 0, customerVersionFee: '0', confirmedLaborFee: '6.50', needsCadConfirmation: 'false', needsMold: true, remark: ' 第一行\n第二行 ', gramWeight: {}, dxfFiles: 'invalid', unknownSecret: 'private' }, true)
  assert.equal(result.orderQuantity, '0')
  assert.equal(result.customerVersionFee, '0')
  assert.equal(result.confirmedLaborFee, '6.50')
  assert.equal(result.needsCadConfirmation, false)
  assert.equal(result.needsMold, true)
  assert.equal(result.remark, '第一行\n第二行')
  assert.equal(result.gramWeight, null)
  assert.equal(result.style, null)
  assert.deepEqual(result.dxfFiles, [])
  assert.equal(Object.hasOwn(result, 'unknownSecret'), false)
})

test('SQL projection and response mapping both exclude procurement-sensitive values without permission', () => {
  const payload = Object.fromEntries([...productionListRestrictedFields].map((field) => [field, 'private']))
  const result = productionListExtraValues('order-1', payload, false)
  const projection = productionListExtraPayloadSql(false)
  for (const field of productionListRestrictedFields) {
    assert.equal(Object.hasOwn(result, field), false, field)
    assert.equal(projection.includes("'" + field + "'"), false, field)
  }
  assert.match(projection, /jsonb_build_object/)
  assert.match(projection, /'orderQuantity'/)
})
