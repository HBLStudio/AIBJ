import assert from 'node:assert/strict'
import test from 'node:test'
import { productionExtraColumnExpressions, productionListExtraPayloadSql, productionListExtraValues } from './production-order-list-extra-fields.js'
import { productionListAttachmentFields, productionListBooleanFields, productionListFieldVisible, productionListNumberFields, productionListRestrictedFields, productionListTextFields } from '../../shared/production-list-fields.js'

test('labor flow reflects an explicit decision in both raw details and SQL-projected lists', () => {
  for (const skip of [true, 'true']) assert.equal(productionListExtraValues('order', { skipLaborConfirmation: skip }, true).laborFlow, '否')
  for (const skip of [false, 'false']) assert.equal(productionListExtraValues('order', { skipLaborConfirmation: skip }, true).laborFlow, '是')
  for (const [oldValue, newValue] of [['需要工费审核', '是'], ['直接合同下单', '否'], ['是', '是'], ['否', '否']]) {
    assert.equal(productionListExtraValues('order', { laborFlow: oldValue }, false).laborFlow, newValue)
  }
  for (const payload of [{}, { skipLaborConfirmation: null }, { laborFlow: 'unknown' }]) assert.equal(productionListExtraValues('order', payload, true).laborFlow, '是')
  assert.deepEqual(productionExtraColumnExpressions.laborFlow.options, ['是', '否'])
  assert.ok(productionListExtraPayloadSql(true).includes(productionExtraColumnExpressions.laborFlow.expression))
})

test('AI-generated SKU values are projected from their saved value and can be filtered as text', () => {
  const value = productionListExtraValues('order', { aiGeneratedSku: '  MOR100-14K-3X5-9#-0.2U  ' }, true)
  assert.equal(value.aiGeneratedSku, 'MOR100-14K-3X5-9#-0.2U')
  assert.match(productionExtraColumnExpressions.aiGeneratedSku.expression, /aiGeneratedSku/)
  assert.match(productionListExtraPayloadSql(true), /aiGeneratedSku/)
})

test('the production list carries the saved returned contract marker into its edit permissions', () => {
  assert.match(productionListExtraPayloadSql(false), /'contractReturnPending', po.payload->'contractReturnPending'/)
})

test('empty or malformed list payloads yield null scalar values and empty attachment arrays', () => {
  for (const payload of [null, undefined, [], '', 1, false]) {
    const result = productionListExtraValues('order-1', payload, true)
    for (const field of [...productionListTextFields, ...productionListNumberFields, ...productionListBooleanFields]) {
      if (!productionListFieldVisible(field, true)) {
        assert.equal(Object.hasOwn(result, field), false, field)
        continue
      }
      if (field === 'laborFlow') assert.equal(result[field], '是', field)
      else assert.equal(result[field], null, field)
    }
    for (const field of productionListAttachmentFields) assert.deepEqual(result[field], [], field)
  }
})

test('list mapping preserves valid zero and boolean values without inventing missing historical data', () => {
  const result = productionListExtraValues('order-1', { orderQuantity: 0, customerVersionFee: '0', confirmedLaborFee: '6.50', needsCadConfirmation: 'false', needsMold: true, remark: ' 第一行\n第二行 ', gramWeight: {}, dxfFiles: 'invalid', unknownSecret: 'private' }, true)
  assert.equal(result.orderQuantity, '0')
  assert.equal(result.customerVersionFee, '0')
  assert.equal(Object.hasOwn(result, 'confirmedLaborFee'), false)
  assert.equal(result.needsCadConfirmation, false)
  assert.equal(result.needsMold, true)
  assert.equal(result.remark, '第一行\n第二行')
  assert.equal(result.gramWeight, null)
  assert.equal(result.style, null)
  assert.deepEqual(result.dxfFiles, [])
  assert.equal(Object.hasOwn(result, 'unknownSecret'), false)
})

test('final confirmation images are returned as authorized production attachment URLs', () => {
  const result = productionListExtraValues('order-1', { finalConfirmationImages: [{ asset_id: 'final-asset', name: 'final.jpg' }] }, true)
  assert.deepEqual(result.finalConfirmationImages, [{
    url: '/api/production-workspace/order-1/images/final-asset',
    name: 'final.jpg',
    fileToken: 'final-asset',
    contentType: undefined,
  }])
  assert.equal(productionExtraColumnExpressions.finalConfirmationImages.type, 'image')
})

test('workflow media keep legacy field attachments, permissions and matching filter projections', () => {
  for (const [slot, label] of [['sampleImages', '样品实物图'], ['moldImages', '模具影像']]) {
    const result = productionListExtraValues('order-1', { [slot!]: [], fields: { [label!]: [{ file_token: 'history', name: 'history.mp4', type: 'video/mp4' }] } }, false)
    const files = result[slot!] as Array<{ fileToken: string }>
    assert.equal(files[0]?.fileToken, 'history')
    assert.ok(productionListExtraPayloadSql(false).includes(label!))
    assert.ok(productionExtraColumnExpressions[slot!].expression.includes(label!))
  }
})

test('final confirmation list and filters retain missing-field history but respect explicit empty arrays', () => {
  const old = [{ asset_id: 'historical', name: '历史确认图.png' }]
  for (const fields of [{ finalConfirmationImages: old }, { 最终确认图片: old }]) {
    const historical = productionListExtraValues('order', { fields }, true).finalConfirmationImages as Array<{ fileToken: string }>
    assert.equal(historical[0]?.fileToken, 'historical')
    assert.deepEqual(productionListExtraValues('order', { fields, finalConfirmationImages: [] }, true).finalConfirmationImages, [])
  }
  for (const sql of [productionListExtraPayloadSql(true), productionExtraColumnExpressions.finalConfirmationImages.expression]) {
    assert.match(sql, /jsonb_typeof\(po.payload->'finalConfirmationImages'\) = 'array'/)
    assert.match(sql, /fields,最终确认图片/)
  }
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
