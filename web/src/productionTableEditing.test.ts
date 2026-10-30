import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCellEditor, productionCellInputValue, productionCellPatch, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const record = { id: 'order', status: '待指派跟单员', orderType: '大货', sku: 'BUSINESS', businessSku: 'BUSINESS', salesperson: { unionId: 'sales' }, handler: { unionId: 'follower' }, voided: false, complete: false } as ProductionListRecord
const access: ProductionTableAccess = { unionId: 'sales', roleCodes: ['sales'], permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, actions: ['confirm_order'] } }

test('only existing owner fields and assignment-stage choices are editable', () => {
  assert.equal(productionCellInputValue('saleCurrency', { ...record, salePrice: null, saleCurrency: 'EUR' }), 'EUR')
  for (const field of ['sampleImages', 'moldImages']) assert.equal(productionCellEditor(field, record, access), null)
  for (const field of ['sku', 'businessSku', 'productionRequirements', 'mabangOrder', 'expectedQuantity', 'salePrice', 'saleCurrency', 'customerVersionFee', 'remark', 'quoteDetails', 'orderQuantity', 'orderType', 'urgency', 'needsCadConfirmation', 'needsMold', 'style', 'material', 'gramWeight', 'castingWeight']) assert.ok(productionCellEditor(field, record, access), field)
  for (const field of ['status', 'cadResult', 'sampleResult', 'supplier', 'supplierUnitPrice', 'salesperson', 'saleExchangeRate', 'salePriceRmb', 'followerSku']) assert.equal(productionCellEditor(field, record, access), null, field)
  assert.equal(productionCellEditor('needsMold', { ...record, orderType: '样品' }, access), null)
  for (const changed of [{ ...record, status: '待提交CAD' }, { ...record, salesperson: { unionId: 'other', name: '其他人' } }, { ...record, complete: true }, { ...record, voided: true }]) assert.equal(productionCellEditor('businessSku', changed, access), null)
  assert.equal(productionCellEditor('urgency', record, { ...access, permissions: { ...access.permissions!, actions: [] } }), null)
  assert.equal(productionCellEditor('businessSku', record, { ...access, permissions: undefined }), null)
})

test('SKU writes its displayed responsibility field and never silently switches source', () => {
  assert.equal(productionCellEditor('sku', record, access)?.key, 'sku')
  assert.equal(productionCellInputValue('sku', record), 'BUSINESS')
  const followed = { ...record, status: '待确认供应商', followerSku: 'FOLLOWER' }
  assert.equal(productionCellEditor('sku', followed, access), null)
  const follower: ProductionTableAccess = { unionId: 'follower', roleCodes: ['order_follower'], permissions: { ...access.permissions!, editFollowerFields: true } }
  assert.equal(productionCellEditor('sku', followed, follower)?.key, 'followerSku')
  assert.equal(productionCellInputValue('sku', followed), 'FOLLOWER')
  assert.equal(productionCellEditor('followerSku', { ...followed, handler: null }, follower), null)
  assert.equal(productionCellEditor('sku', { ...followed, status: '待提交CAD' }, follower)?.key, 'followerSku')
})

test('single-field patches preserve zero and false, validate numbers and retain blank optional values', () => {
  const quantity = productionCellEditor('orderQuantity', record, access)!
  assert.deepEqual(productionCellPatch(quantity, '0'), { inline: true, orderQuantity: 0 })
  for (const value of ['', '-1', 'Infinity', 'NaN', '123abc']) assert.throws(() => productionCellPatch(quantity, value))
  const expected = productionCellEditor('expectedQuantity', record, access)!
  assert.deepEqual(productionCellPatch(expected, ''), { expectedQuantity: '' })
  const cad = productionCellEditor('needsCadConfirmation', record, access)!
  assert.deepEqual(productionCellPatch(cad, '否'), { inline: true, needsCadConfirmation: false })
  assert.throws(() => productionCellPatch(cad, '其它'))
  const sku = productionCellEditor('businessSku', record, access)!
  assert.deepEqual(productionCellPatch(sku, '  00012  '), { sku: '00012' })
  assert.throws(() => productionCellPatch(sku, 'x'.repeat(201)))
})

test('person selectors save union IDs, supplier drafts respect follower and linked quote boundaries', () => {
  const choices = { handlers: [{ unionId: 'follower-new', name: '新跟单员' }], quoters: [{ unionId: 'quoter-new', name: '新报价员' }], suppliers: [{ name: '供应商', purchaserUnionId: 'purchaser', purchaserName: '采购员' }] }
  const handler = productionCellEditor('handler', record, { ...access, choices })!
  assert.deepEqual(productionCellPatch(handler, 'follower-new'), { handlerId: 'follower-new' })
  assert.throws(() => productionCellPatch(handler, '新跟单员'))
  assert.equal(productionCellInputValue('handler', record), 'follower')
  const follower = { ...access, unionId: 'follower', roleCodes: ['order_follower'], choices, permissions: { ...access.permissions!, editFollowerFields: true, actions: ['confirm_supplier'] } }
  const current = { ...record, status: '待确认供应商' }
  for (const field of ['supplier', 'quoter', 'followerRequirements']) assert.ok(productionCellEditor(field, current, follower), field)
  const quoter = productionCellEditor('quoter', current, follower)!
  assert.deepEqual(productionCellPatch(quoter, 'quoter-new'), { quoterUnionId: 'quoter-new' })
  for (const field of ['supplier', 'quoter']) {
    assert.equal(productionCellEditor(field, { ...current, orderStatus: '未下发' }, follower), null)
    assert.equal(productionCellEditor(field, { ...current, handler: null }, follower), null)
    assert.equal(productionCellEditor(field, record, follower), null)
  }
})
