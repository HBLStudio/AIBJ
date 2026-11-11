import assert from 'node:assert/strict'
import test from 'node:test'
import { productionColumnOwnership } from './productionColumnOwnership'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionFields, type ProductionListRecord } from './productionWorkspaceTypes'

const access = (role: string, actor: string): ProductionTableAccess => ({
  unionId: actor, roleCodes: [role],
  permissions: { createManual: false, editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] },
})

test('administrator has exactly the regular field stage gates, including end stages and attachments', () => {
  const admin = access('super_admin', 'admin')
  const stages = [...productionFields.find((field) => field.id === 'status')!.options!, '已完成', '已作废']
  for (const field of productionFields) for (const status of stages) {
    const follower = productionColumnOwnership(field.id) === 'follower'
    const record = {
      status, orderType: '大货', complete: status === '已完成', voided: ['作废', '已作废', '退货'].includes(status),
      salesperson: { unionId: 'sales' }, handler: { unionId: 'follower' },
    } as ProductionListRecord
    const owner = access(follower ? 'order_follower' : 'sales', follower ? 'follower' : 'sales')
    const editable = (current: ProductionTableAccess) => Boolean(productionCellEditor(field.id, record, current) || productionTableUploadSlot(field.id, record, current))
    assert.equal(editable(admin), editable(owner), `${field.label}:${status}`)
  }
})

test('same-person exception requires administrator to personally own both responsibilities', () => {
  const record = {
    status: '工费确认中', orderType: '大货', salesperson: { unionId: 'person' }, handler: { unionId: 'person' },
    complete: false, voided: false,
  } as ProductionListRecord
  assert.equal(productionCellEditor('followerRequirements', record, access('super_admin', 'other')), null)
  assert.ok(productionCellEditor('followerRequirements', record, access('super_admin', 'person')))
  assert.equal(productionCellEditor('followerRequirements', record, { ...access('super_admin', 'person'), permissions: { ...access('super_admin', 'person').permissions!, editFollowerFields: false } }), null)
})
