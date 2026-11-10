import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const access: ProductionTableAccess = { unionId: 'follower', roleCodes: ['order_follower'], permissions: { createManual: false, editSalesFields: false, editFollowerFields: true, actions: [] } }
const record = { id: 'order', status: '待提交CAD', handler: { unionId: 'follower', name: '跟单' }, complete: false, voided: false } as ProductionListRecord

test('returned list records reopen all three fields despite existing labor and contract history', () => {
  const returned = { ...record, status: '待确认供应商', laborStatus: '退回跟单', orderStatus: '已下发', relatedQuoteAmbiguous: false }
  for (const status of ['工费确认中', '待确认供应商', '工费确认中', '待确认供应商', '待合同下单']) {
    const current = { ...returned, status }
    const editable = status === '待确认供应商'
    for (const field of ['followerSku', 'followerRequirements']) assert.equal(Boolean(productionCellEditor(field, current, access)), editable)
    assert.equal(productionTableUploadSlot('cadImages', current, access), editable ? 'cadImages' : null)
  }
  for (const status of ['待提交CAD', '待确认CAD']) {
    const current = { ...returned, status }
    assert.ok(productionCellEditor('followerSku', current, access))
    assert.ok(productionCellEditor('followerRequirements', current, access))
    assert.equal(productionTableUploadSlot('cadImages', current, access), 'cadImages')
  }
})

test('list follower fields and CAD remain editable before labor submission', () => {
  for (const status of ['待提交CAD', '待确认CAD', '待确认供应商']) {
    const current = { ...record, status }
    assert.ok(productionCellEditor('followerSku', current, access), status)
    assert.ok(productionCellEditor('followerRequirements', current, access), status)
    assert.equal(productionTableUploadSlot('cadImages', current, access), 'cadImages', status)
  }
})

test('list editing locks after submission and for closed orders or unauthorized identities', () => {
  const orders = ['待指派跟单员', '工费确认中', '待合同下单', '待提交模具影像', '待确认模具影像', '待寄回样品', '待提交样品图', '待确认样品', '待重新做判断', '待确认作废', '已完成', '已作废', ''].map((status) => ({ ...record, status }))
  orders.push({ ...record, complete: true }, { ...record, voided: true })
  for (const current of orders) {
    assert.equal(productionCellEditor('followerSku', current, access), null, current.status)
    assert.equal(productionCellEditor('followerRequirements', current, access), null, current.status)
    assert.equal(productionTableUploadSlot('cadImages', current, access), null, current.status)
  }
  for (const denied of [{ ...access, unionId: 'other' }, { ...access, roleCodes: ['sales'] }, { ...access, permissions: undefined }]) {
    assert.equal(productionCellEditor('followerSku', record, denied), null)
    assert.equal(productionTableUploadSlot('cadImages', record, denied), null)
  }
})
