import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCellEditor, productionCellInputValue, productionCellPatch, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const record = { id: 'order', status: '待指派跟单员', orderType: '大货', sku: 'BUSINESS', businessSku: 'BUSINESS', salesperson: { unionId: 'sales' }, handler: { unionId: 'follower' }, voided: false, complete: false } as ProductionListRecord
const access: ProductionTableAccess = { unionId: 'sales', roleCodes: ['sales'], permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, actions: ['confirm_order'] } }

test('Mabang number alone remains editable by its business owner at every stage', () => {
  for (const status of ['待指派跟单员', '待提交CAD', '待确认供应商', '工费确认中', '待合同下单', '待确认样品', '已完成', '已作废']) {
    const current = { ...record, status, complete: status === '已完成', voided: status === '已作废' }
    const editor = productionCellEditor('mabangOrder', current, access)
    assert.ok(editor, status)
    assert.deepEqual(productionCellPatch(editor, '  0  '), { mabangOrder: '0' })
    assert.deepEqual(productionCellPatch(editor, ''), { mabangOrder: '' })
    for (const denied of [{ ...access, unionId: 'other' }, { ...access, roleCodes: ['order_follower'] }, { ...access, permissions: { ...access.permissions!, editSalesFields: false } }]) {
      assert.equal(productionCellEditor('mabangOrder', current, denied), null)
    }
    assert.ok(productionCellEditor('mabangOrder', current, { ...access, roleCodes: ['super_admin'], unionId: 'admin' }))
  }
})

test('only existing owner fields and assignment-stage choices are editable', () => {
  assert.equal(productionCellInputValue('saleCurrency', { ...record, salePrice: null, saleCurrency: 'EUR' }), 'EUR')
  for (const field of ['sampleImages', 'moldImages']) assert.equal(productionCellEditor(field, record, access), null)
  for (const field of ['businessSku', 'productionRequirements', 'mabangOrder', 'expectedQuantity', 'salePrice', 'saleCurrency', 'customerVersionFee', 'remark', 'quoteDetails', 'orderQuantity', 'orderType', 'urgency', 'needsCadConfirmation', 'needsMold', 'style', 'material', 'gramWeight', 'castingWeight']) assert.ok(productionCellEditor(field, record, access), field)
  for (const field of ['sku', 'status', 'cadResult', 'sampleResult', 'supplier', 'supplierUnitPrice', 'salesperson', 'saleExchangeRate', 'salePriceRmb', 'followerSku']) assert.equal(productionCellEditor(field, record, access), null, field)
  assert.equal(productionCellEditor('needsMold', { ...record, orderType: '样品' }, access), null)
  for (const changed of [{ ...record, status: '待提交CAD' }, { ...record, salesperson: { unionId: 'other', name: '其他人' } }, { ...record, complete: true }, { ...record, voided: true }, { ...record, status: '结单待审核' }, { ...record, status: '已结单', complete: true }]) assert.equal(productionCellEditor('businessSku', changed, access), null)
  assert.equal(productionCellEditor('urgency', record, { ...access, permissions: { ...access.permissions!, actions: [] } }), null)
  assert.equal(productionCellEditor('businessSku', record, { ...access, permissions: undefined }), null)
})

test('SKU is readonly while its explicitly named source columns keep their permissions', () => {
  assert.equal(productionCellEditor('sku', record, access), null)
  assert.equal(productionCellInputValue('sku', record), 'BUSINESS')
  const followed = { ...record, status: '待确认供应商', sku: 'FOLLOWER', followerSku: 'FOLLOWER' }
  assert.equal(productionCellEditor('sku', followed, access), null)
  const follower: ProductionTableAccess = { unionId: 'follower', roleCodes: ['order_follower'], permissions: { ...access.permissions!, editFollowerFields: true } }
  assert.equal(productionCellEditor('sku', followed, follower), null)
  assert.equal(productionCellEditor('followerSku', followed, follower)?.key, 'followerSku')
  assert.equal(productionCellInputValue('sku', followed), 'FOLLOWER')
  assert.equal(productionCellEditor('followerSku', { ...followed, handler: null }, follower), null)
  assert.equal(productionCellEditor('sku', { ...followed, status: '待提交CAD' }, follower), null)
  assert.equal(productionCellEditor('followerSku', { ...followed, status: '结单待审核' }, follower), null)
  assert.equal(productionCellEditor('followerSku', { ...followed, status: '已结单', complete: true }, follower), null)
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
  // A linked order still undergoing labor processing locks both choices.
  assert.equal(productionCellEditor('supplier', { ...current, orderStatus: '未下发' }, follower), null)
  assert.equal(productionCellEditor('quoter', { ...current, orderStatus: '未下发' }, follower), null)
  const returned = { ...current, laborStatus: '退回跟单', orderStatus: '已撤回', contractReturnPending: true }
  assert.equal(productionCellEditor('supplier', returned, follower)?.endpoint, 'supplier')
  assert.equal(productionCellEditor('quoter', returned, follower), null)
  assert.equal(productionCellEditor('supplier', { ...returned, status: '工费确认中' }, follower), null)
  assert.equal(productionCellEditor('supplier', { ...returned, relatedQuoteAmbiguous: true }, follower), null)
  const laborReturned = { ...current, hasLinkedQuote: true, laborStatus: '退回跟单', orderStatus: '未下发' }
  assert.deepEqual(productionCellPatch(productionCellEditor('supplier', laborReturned, follower)!, '供应商'), { supplier: '供应商' })
  for (const field of ['quoter', 'laborFlow']) assert.equal(productionCellEditor(field, laborReturned, follower), null)
  for (const locked of [{ contractPreviouslyIssued: true }, { orderStatus: '已下发' }, { relatedQuoteAmbiguous: true }, { supplierDraftLinkConflict: true }, { status: '工费确认中' }, { handler: null }, { orderStatus: null }]) {
    assert.equal(productionCellEditor('supplier', { ...laborReturned, ...locked }, follower), null)
  }
  for (const field of ['supplier', 'quoter']) {
    assert.equal(productionCellEditor(field, { ...current, handler: null }, follower), null)
    assert.equal(productionCellEditor(field, record, follower), null)
  }
})
