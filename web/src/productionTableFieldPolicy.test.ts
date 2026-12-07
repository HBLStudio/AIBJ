import assert from 'node:assert/strict'
import test from 'node:test'
import { productionFields, type ProductionListRecord } from './productionWorkspaceTypes'
import { productionCellEditor, productionCellPatch, type ProductionTableAccess } from './productionTableEditing'
import { productionTableFieldAction, productionTableReadOnlyReason, productionTableUploadSlot } from './productionTableFieldPolicy'

const record = { id: 'order', status: '待指派跟单员', orderType: '大货', salesperson: { unionId: 'sales', name: '业务员' }, handler: { unionId: 'follower', name: '跟单员' }, complete: false, voided: false } as ProductionListRecord
const access: ProductionTableAccess = { unionId: 'sales', roleCodes: ['sales'], permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, actions: ['confirm_order'] } }

test('design developer edits assigned follower fields and CAD only with policy permission', () => {
  const stage = { ...record, status: '待提交CAD' }
  const developer = { ...access, unionId: 'follower', roleCodes: ['design_dev'], permissions: { ...access.permissions!, editFollowerFields: true } }
  assert.equal(productionCellEditor('followerSku', stage, developer)?.key, 'followerSku')
  assert.equal(productionTableUploadSlot('cadImages', stage, developer), 'cadImages')
  assert.equal(productionCellEditor('followerSku', stage, { ...developer, unionId: 'other' }), null)
  assert.equal(productionTableUploadSlot('cadImages', stage, { ...developer, unionId: 'other' }), null)
  assert.equal(productionCellEditor('followerSku', stage, { ...developer, permissions: { ...developer.permissions, editFollowerFields: false } }), null)
})

test('every configured column has an editor, a contextual panel, or an explicit read-only explanation', () => {
  for (const field of productionFields) assert.ok(productionCellEditor(field.id, record, access) || productionTableFieldAction(field.id) || productionTableReadOnlyReason(field.id, record), field.label)
  for (const field of ['image', 'customerLogos', 'dxfFiles', 'packagingImages', 'cadImages', 'finalConfirmationImages']) assert.equal(productionTableFieldAction(field), 'attachment')
  for (const field of ['cadResult', 'sampleResult', 'status', 'orderStatus']) assert.equal(productionTableFieldAction(field), 'workflow')
  assert.match(productionTableReadOnlyReason('purchaser', record), /供应商/)
  assert.match(productionTableReadOnlyReason('salePriceRmb', record), /自动计算/)
})

test('attachment uploads retain owner, policy and stage permissions including closed orders', () => {
  for (const field of ['sampleImages', 'moldImages']) {
    assert.equal(productionTableFieldAction(field), 'attachment')
    for (const roleCodes of [['sales'], ['order_follower'], ['super_admin']]) {
      assert.equal(productionTableUploadSlot(field, record, { ...access, roleCodes }), null)
    }
    assert.match(productionTableReadOnlyReason(field, { ...record, complete: true }), /查看.*流程操作/)
  }
  for (const field of ['image', 'customerLogos', 'dxfFiles']) assert.ok(productionTableUploadSlot(field, record, access))
  for (const changed of [{ ...record, salesperson: null }, { ...record, complete: true }, { ...record, status: '待确认CAD' }, { ...record, status: '结单待审核' }, { ...record, status: '已结单', complete: true }]) assert.equal(productionTableUploadSlot('customerLogos', changed, access), null)
  assert.equal(productionTableUploadSlot('packagingImages', record, access), null)
  const follower = { ...access, unionId: 'follower', roleCodes: ['order_follower'], permissions: { ...access.permissions!, editFollowerFields: true } }
  assert.equal(productionTableUploadSlot('cadImages', { ...record, status: '待提交CAD' }, follower), 'cadImages')
  assert.equal(productionTableUploadSlot('cadImages', record, follower), null)
  assert.equal(productionTableUploadSlot('cadImages', { ...record, status: '结单待审核' }, follower), null)
  assert.equal(productionTableUploadSlot('cadImages', { ...record, status: '已结单', complete: true }, follower), null)
  for (const changed of [record, { ...record, status: '待确认样品' }, { ...record, status: '待确认供应商' }, { ...record, status: '工费确认中' }, { ...record, status: '已完成', complete: true }, { ...record, status: '已作废', voided: true }]) {
    assert.equal(productionTableUploadSlot('finalConfirmationImages', changed, follower), 'finalConfirmationImages')
  }
  assert.equal(productionTableUploadSlot('finalConfirmationImages', { ...record, status: '待确认样品', handler: null }, follower), null)
  assert.equal(productionTableUploadSlot('finalConfirmationImages', record, { ...follower, permissions: { ...follower.permissions!, editFollowerFields: false } }), null)
  assert.match(productionTableReadOnlyReason('finalConfirmationImages', { ...record, complete: true }), /跟单资料编辑权限/)
})

test('labor review checkbox is editable only before supplier confirmation', () => {
  const follower: ProductionTableAccess = { unionId: 'follower', roleCodes: ['order_follower'], permissions: { createManual: false, editSalesFields: false, editFollowerFields: true, actions: ['confirm_supplier'] } }
  const supplierStage = { ...record, status: '待确认供应商' }
  const editor = productionCellEditor('laborFlow', supplierStage, follower)
  assert.deepEqual(editor, { key: 'needLaborConfirmation', kind: 'select', endpoint: 'supplier', options: ['是', '否'] })
  assert.deepEqual(productionCellPatch(editor!, '是'), { needLaborConfirmation: true })
  assert.deepEqual(productionCellPatch(editor!, '否'), { needLaborConfirmation: false })
  for (const locked of [record, { ...supplierStage, handler: { unionId: 'other', name: '其他跟单员' } }, { ...supplierStage, relatedQuoteAmbiguous: true }, { ...supplierStage, orderStatus: '已下发' }, { ...supplierStage, status: '工费确认中' }]) {
    assert.equal(productionCellEditor('laborFlow', locked, follower), null)
  }
  assert.equal(productionCellEditor('laborFlow', supplierStage, access), null)
})
