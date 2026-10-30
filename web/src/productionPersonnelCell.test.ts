import test from 'node:test'
import assert from 'node:assert/strict'
import { productionCellEditor, productionCellPatch, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const choices = { handlers: [{ unionId: 'follower', name: '跟单员' }], quoters: [{ unionId: 'quoter', name: '报价员' }], suppliers: [] }
const record = { id: 'record', status: '待指派跟单员', salesperson: { unionId: 'sales', name: '业务员' }, handler: { unionId: 'follower', name: '跟单员' }, quoter: { unionId: 'quoter', name: '报价员' } } as ProductionListRecord
const access: ProductionTableAccess = { unionId: 'sales', roleCodes: ['sales'], choices, permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, actions: ['confirm_order'] } }

test('editable handler draft accepts explicit clearing without allowing unknown people', () => {
  const editor = productionCellEditor('handler', record, access)!
  assert.deepEqual(productionCellPatch(editor, ''), { handlerId: null })
  assert.throws(() => productionCellPatch(editor, 'unknown'), /有效选项/)
})

test('editable quoter draft accepts clearing while supplier and ordinary selects remain required', () => {
  const followerAccess = { ...access, unionId: 'follower', roleCodes: ['order_follower'], permissions: { ...access.permissions!, editFollowerFields: true, actions: ['confirm_supplier'] } }
  const current = { ...record, status: '待确认供应商' }
  assert.deepEqual(productionCellPatch(productionCellEditor('quoter', current, followerAccess)!, ''), { quoterUnionId: null })
  assert.throws(() => productionCellPatch(productionCellEditor('supplier', current, followerAccess)!, ''), /有效选项/)
  assert.throws(() => productionCellPatch({ key: 'orderType', endpoint: 'assignment', kind: 'select', options: ['大货', '样品'] }, ''), /有效选项/)
})

test('clearing preserves ownership, stage and readonly personnel restrictions', () => {
  assert.equal(productionCellEditor('handler', { ...record, status: '待提交CAD' }, access), null)
  assert.equal(productionCellEditor('handler', record, { ...access, unionId: 'other' }), null)
  assert.equal(productionCellEditor('salesperson', record, access), null)
})
