import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCellEditor } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionRecordAccess } from './productionRecordAccess'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { canUseProductionCustomExport } from '../../shared/production-custom-export'
import { canExportProductionInventory } from '../../shared/production-inventory-export'

const row = { id: 'other', status: '已完成', complete: true, voided: false, orderType: '大货',
  salesperson: { unionId: 'other-sales' }, handler: { unionId: 'other-follow' } } as ProductionListRecord
const permissions = { createManual: false, editSalesFields: true, editFollowerFields: true, actions: [] }
const access = { unionId: 'actor', roleCodes: ['workspace_editor'], permissions }

test('scoped editor can maintain existing fields and attachments across owners and terminal stages without actions', () => {
  for (const record of [row, { ...row, complete: false, voided: true, status: '已作废' }]) {
    for (const field of ['businessSku', 'followerSku', 'productionRequirements', 'followerRequirements', 'remark', 'mabangOrder', 'orderQuantity', 'handler', 'supplier', 'quoter', 'laborFlow']) {
      assert.ok(productionCellEditor(field, record, access), field)
    }
    for (const field of ['image', 'customerLogos', 'dxfFiles', 'cadImages', 'finalConfirmationImages']) {
      assert.ok(productionTableUploadSlot(field, record, access), field)
    }
    assert.deepEqual(productionRecordAccess(record, access).actions, [])
  }
})

test('scope editing keeps sources, calculations, workflow media and disabled policies protected', () => {
  for (const field of ['sku', 'salesperson', 'purchaser', 'salePriceRmb', 'saleExchangeRate', 'supplierUnitPrice', 'recordId', 'status', 'sampleResult']) assert.equal(productionCellEditor(field, row, access), null, field)
  for (const field of ['sampleImages', 'moldImages', 'packagingImages']) assert.equal(productionTableUploadSlot(field, row, access), null)
  for (const field of ['followerSku', 'followerRequirements']) assert.equal(productionCellEditor(field, { ...row, designSourceSync: true }, access), null)
  assert.equal(productionTableUploadSlot('finalConfirmationImages', { ...row, finalConfirmationFromCad: true }, access), null)
  assert.equal(productionCellEditor('supplier', { ...row, orderStatus: '已下发' }, access), null)
  assert.equal(productionCellEditor('businessSku', row, { ...access, permissions: { ...permissions, editSalesFields: false } }), null)
})

test('reader all-record visibility does not turn ordinary owner policies into all-record editing', () => {
  for (const roleCodes of [['workspace_reader'], ['workspace_reader', 'sales'], ['workspace_reader', 'order_follower']]) {
    const mixed = { ...access, roleCodes }
    for (const field of ['businessSku', 'followerSku', 'handler', 'supplier', 'mabangOrder']) assert.equal(productionCellEditor(field, { ...row, status: '待指派跟单员', complete: false }, mixed), null)
  }
  const own = { ...row, status: '待指派跟单员', complete: false, salesperson: { unionId: 'actor', name: '本人' } }
  assert.ok(productionCellEditor('businessSku', own, { ...access, roleCodes: ['workspace_reader', 'sales'] }))
})

test('scoped readers and editors can export the records and fields they can read', () => {
  for (const role of ['workspace_reader', 'workspace_editor']) {
    assert.equal(canUseProductionCustomExport([role]), true)
    assert.equal(canExportProductionInventory([role, 'sales']), true)
  }
})

test('editor retains existing same-owner job capabilities while pure editor receives no workflow actions', () => {
  const owned = { ...row, salesperson: { unionId: 'actor', name: '本人' }, handler: { unionId: 'actor', name: '本人' },
    sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_supplier'] } }
  const disabledPolicies = { ...permissions, editSalesFields: false, editFollowerFields: false, actions: ['confirm_order'] }
  const mixed = { ...access, roleCodes: ['workspace_editor', 'sales'], permissions: disabledPolicies }
  assert.ok(productionCellEditor('businessSku', owned, mixed))
  assert.ok(productionCellEditor('followerRequirements', owned, mixed))
  assert.deepEqual(productionRecordAccess(owned, mixed).actions, ['confirm_supplier'])
  assert.deepEqual(productionRecordAccess(owned, { ...mixed, roleCodes: ['workspace_editor'] }).actions, [])
})
