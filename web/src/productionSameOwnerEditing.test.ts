import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionRowActions } from './productionRowAction'
import { productionAvailableFields, type ProductionListRecord } from './productionWorkspaceTypes'

const access: ProductionTableAccess = {
  unionId: 'person', roleCodes: ['design_dev'],
  permissions: { createManual: true, editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] },
}
const record = {
  id: 'order', orderType: '大货', salesperson: { unionId: 'person', name: '本人' },
  handler: { unionId: 'person', name: '本人' }, complete: false, voided: false,
} as ProductionListRecord
const stages = ['待提交CAD', '工费确认中', '待合同下单', '待确认样品', '已完成', '已作废', '退货']

test('same owner and follower edits business, follower and assignment fields throughout workflow', () => {
  for (const status of stages) {
    const row = { ...record, status, complete: status === '已完成', voided: status === '已作废' }
    for (const field of ['businessSku', 'productionRequirements', 'followerSku', 'followerRequirements', 'remark', 'salePrice', 'orderQuantity', 'needsCadConfirmation', 'handler', 'supplier', 'quoter', 'laborFlow']) {
      assert.ok(productionCellEditor(field, row, access), `${status}: ${field}`)
    }
    for (const field of ['image', 'customerLogos', 'dxfFiles', 'cadImages']) {
      assert.ok(productionTableUploadSlot(field, row, access), `${status}: ${field}`)
    }
    for (const field of ['status', 'salePriceRmb', 'createdAt']) assert.equal(productionCellEditor(field, row, access), null)
  }
})

test('same person stage exception retains field policies, roles, actor ownership and linked-document guards', () => {
  const row = { ...record, status: '工费确认中' }
  assert.equal(productionCellEditor('remark', row, { ...access, unionId: 'other' }), null)
  assert.equal(productionCellEditor('remark', row, { ...access, roleCodes: ['production_reader'] }), null)
  assert.equal(productionCellEditor('businessSku', row, { ...access, permissions: { ...access.permissions!, editSalesFields: false } }), null)
  assert.equal(productionTableUploadSlot('cadImages', row, { ...access, permissions: { ...access.permissions!, editFollowerFields: false } }), null)
  assert.equal(productionCellEditor('remark', { ...row, handler: { unionId: 'other', name: '另一人' } }, access), null)
  for (const guard of [{ relatedQuoteAmbiguous: true }, { orderStatus: '已下发' }]) {
    for (const field of ['supplier', 'quoter', 'laborFlow']) assert.equal(productionCellEditor(field, { ...row, ...guard }, access), null)
  }
  const followerAccess = { ...access, roleCodes: ['order_follower'], permissions: { ...access.permissions!, editSalesFields: false } }
  assert.ok(productionCellEditor('followerRequirements', row, followerAccess))
  assert.ok(productionTableUploadSlot('cadImages', row, followerAccess))
  assert.equal(productionCellEditor('businessSku', row, followerAccess), null)
})

for (const role of ['sales', 'order_follower']) {
  test(`${role} applies server-issued same-owner field and action capabilities symmetrically`, () => {
    const singleRole = {
      ...access, roleCodes: [role],
      permissions: { ...access.permissions!, editSalesFields: role === 'sales', editFollowerFields: role === 'order_follower', actions: role === 'sales' ? ['confirm_order'] : ['confirm_supplier'] },
    }
    for (const status of ['待确认供应商', ...stages]) {
      const row = { ...record, status, complete: status === '已完成', voided: status === '已作废', sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] } }
      for (const field of ['mabangOrder', 'businessSku', 'remark', 'followerSku', 'followerRequirements', 'orderQuantity', 'supplier']) {
        assert.ok(productionCellEditor(field, row, singleRole), `${role} ${status} ${field}`)
      }
      for (const field of ['image', 'cadImages', 'finalConfirmationImages']) assert.ok(productionTableUploadSlot(field, row, singleRole), `${role} ${status} ${field}`)
      for (const field of ['sku', 'supplierUnitPrice', 'salePriceRmb']) assert.equal(productionCellEditor(field, row, singleRole), null)
      assert.equal(productionTableUploadSlot('packagingImages', row, singleRole), null)
      assert.equal(productionCellEditor('supplier', { ...row, orderStatus: '已下发' }, singleRole), null)
      assert.equal(productionCellEditor('supplier', { ...row, relatedQuoteAmbiguous: true }, singleRole), null)
      const denied = { ...row, sameOwnerAccess: { editSalesFields: false, editFollowerFields: false, actions: [] } }
      assert.equal(productionCellEditor('remark', denied, singleRole), null)
      assert.equal(productionTableUploadSlot('finalConfirmationImages', denied, singleRole), null)
      assert.equal(productionCellEditor(role === 'sales' ? 'followerSku' : 'businessSku', { ...row, handler: { unionId: 'other', name: '他人' } }, singleRole), null)
      assert.equal(productionCellEditor('remark', row, { ...singleRole, unionId: 'other' }), null)
    }
    const row = { ...record, status: '待确认供应商', actions: ['confirm_supplier'], sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_supplier'] } }
    assert.equal(productionRowActions(row).submit?.action, 'confirm_supplier')
  })
}

test('same-owner actions and supplier visibility do not depend on ordinary role permissions', () => {
  const row = { ...record, status: '待确认供应商', actions: ['confirm_supplier'], sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_supplier', 'withdraw_submission'] } }
  assert.equal(productionRowActions(row).submit?.action, 'confirm_supplier')
  assert.equal(productionRowActions({ ...row, status: '工费确认中', actions: [] }).withdraw, null)
  assert.equal(productionRowActions({ ...row, actions: [] }).submit, null)
  const fields = productionAvailableFields(false, false, true).map((field) => field.id)
  assert.ok(fields.includes('supplier'))
  for (const field of ['supplierUnitPrice', 'importedTotal', 'confirmedLaborFee', 'supplierNote']) assert.ok(!fields.includes(field), field)
})

test('switching to a pure reader or no roles rejects stale same-owner capabilities and permissions', () => {
  const row = { ...record, status: '待确认供应商', sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] } }
  for (const roleCodes of [['production_reader'], []]) {
    const reader = { ...access, roleCodes }
    for (const current of [row, { ...row, sameOwnerAccess: undefined }]) {
      for (const field of ['mabangOrder', 'businessSku', 'remark', 'followerSku', 'followerRequirements', 'orderQuantity', 'handler', 'supplier']) {
        assert.equal(productionCellEditor(field, current, reader), null, `${roleCodes}: ${field}`)
      }
      for (const field of ['image', 'cadImages', 'finalConfirmationImages']) {
        assert.equal(productionTableUploadSlot(field, current, reader), null, `${roleCodes}: ${field}`)
      }
    }
  }
})

test('a writable production role with reader retains existing record and ordinary field permissions', () => {
  const row = { ...record, status: '待确认供应商', sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] } }
  for (const role of ['sales', 'order_follower', 'design_dev', 'quoter', 'super_admin']) {
    const mixed = { ...access, roleCodes: [role, 'production_reader'] }
    assert.ok(productionCellEditor('businessSku', row, mixed), role)
    assert.ok(productionCellEditor('followerSku', row, mixed), role)
    assert.ok(productionTableUploadSlot('finalConfirmationImages', row, mixed), role)
    const ordinary = { ...row, status: '待指派跟单员', sameOwnerAccess: undefined }
    assert.equal(Boolean(productionCellEditor('businessSku', ordinary, mixed)), role !== 'order_follower', role)
    assert.equal(Boolean(productionCellEditor('followerSku', ordinary, mixed)), ['order_follower', 'design_dev', 'super_admin'].includes(role), role)
  }
})
