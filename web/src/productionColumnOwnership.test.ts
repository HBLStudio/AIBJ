import assert from 'node:assert/strict'
import test from 'node:test'
import { productionColumnOwnership, productionWorkflowOwnership } from './productionColumnOwnership'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionFields, type ProductionListRecord } from './productionWorkspaceTypes'

test('header responsibility matches actual text and attachment editors across workflow stages', () => {
  const record = { id: 'order', status: '待指派跟单员', orderType: '大货', businessSku: 'BUSINESS', salesperson: { unionId: 'sales' }, handler: { unionId: 'follower' }, voided: false, complete: false } as ProductionListRecord
  const owners = (['sales', 'follower'] as const).map((owner) => ({
    owner,
    access: { unionId: owner, roleCodes: [owner === 'sales' ? 'sales' : 'order_follower'], permissions: { createManual: false, editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] } } as ProductionTableAccess,
  }))
  for (const field of productionFields) {
    const actual = owners.filter(({ access }) => ['待指派跟单员', '待提交CAD', '待确认供应商', '工费确认中', '待合同下单', '入库发货'].some((status) =>
      [null, 'FOLLOWER'].some((followerSku) => {
        const current = { ...record, status, followerSku }
        return productionCellEditor(field.id, current, access) || productionTableUploadSlot(field.id, current, access)
      }))).map(({ owner }) => owner)
    const ownership = productionColumnOwnership(field.id)
    if (actual.length === 0) assert.equal(ownership, 'readonly', field.label)
    else {
      assert.ok(actual.length <= 2, field.label)
      assert.ok(actual.includes(ownership as 'sales' | 'follower'), field.label)
    }
  }
})

test('workflow filters use the same responsibility palette without changing for the current role', () => {
  for (const view of ['assign', 'cad', 'sample', 'mold_confirm']) assert.equal(productionWorkflowOwnership(view), 'sales', view)
  for (const view of ['cad_submit', 'supplier', 'mold_media', 'product_media', 'remake']) assert.equal(productionWorkflowOwnership(view), 'follower', view)
  for (const view of ['follow', 'all', 'inbound', 'returned', 'void', 'unknown']) assert.equal(productionWorkflowOwnership(view), 'readonly', view)
})

test('workflow and source fields stay readonly, unknown fields default to readonly', () => {
  for (const field of ['status', 'orderStatus', 'salesperson', 'purchaser', 'salePriceRmb', 'saleExchangeRate', 'sampleImages', 'moldImages', 'packagingImages', 'createdAt', 'updatedAt', 'futureField']) {
    assert.equal(productionColumnOwnership(field), 'readonly', field)
  }
  assert.equal(productionColumnOwnership('handler'), 'sales')
  assert.equal(productionColumnOwnership('mabangOrder'), 'sales')
  assert.equal(productionColumnOwnership('finalConfirmationImages'), 'follower')
  assert.equal(productionColumnOwnership('sku'), 'readonly')
})
