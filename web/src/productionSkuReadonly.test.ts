import assert from 'node:assert/strict'
import test from 'node:test'
import { productionColumnOwnership } from './productionColumnOwnership'
import { productionColumnHelpDetails } from './productionColumnHelp'
import { productionCellEditor, productionCellInputValue, type ProductionTableAccess } from './productionTableEditing'
import { productionTableReadOnlyReason } from './productionTableFieldPolicy'
import { planProductionTableFill } from './productionTableFill'
import { productionFieldById, productionFieldValue, type ProductionListRecord } from './productionWorkspaceTypes'
import { productionCellDisplayValue } from './productionSkuDisplay'

const record = { id: 'order', status: '待指派跟单员', orderType: '大货', sku: 'CURRENT', businessSku: 'BUSINESS', followerSku: 'FOLLOWER', salesperson: { unionId: 'sales' }, handler: { unionId: 'follower' }, voided: false, complete: false } as ProductionListRecord
const access = (role: string): ProductionTableAccess => ({ unionId: role === 'order_follower' ? 'follower' : 'sales', roleCodes: [role], permissions: { createManual: false, editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] } })

test('dynamic SKU stays readonly for every role and workflow stage, including fill', () => {
  for (const role of ['sales', 'order_follower', 'design_dev', 'quoter', 'super_admin', 'production_reader']) {
    for (const status of ['待指派跟单员', '待提交CAD', '待确认供应商', '工费确认中', '待合同下单', '入库发货']) {
      for (const followerSku of [null, '', 'FOLLOWER']) assert.equal(productionCellEditor('sku', { ...record, status, followerSku }, access(role)), null, `${role}:${status}:${followerSku}`)
    }
  }
  assert.throws(() => planProductionTableFill([record, { ...record, id: 'second' }], 'sku', 'order', 'second', 'NEW', access('super_admin')), /不可编辑/)
  assert.ok(productionCellEditor('businessSku', record, access('sales')))
  assert.ok(productionCellEditor('followerSku', { ...record, status: '待确认供应商' }, access('order_follower')))
})

test('SKU display uses two source lines while raw query values and readonly policy remain intact', () => {
  assert.equal(productionCellDisplayValue('sku', record), 'BUSINESS\nFOLLOWER')
  assert.equal(productionFieldValue('sku', record), 'CURRENT')
  assert.equal(productionCellInputValue('sku', record), 'CURRENT')
  assert.equal(productionColumnOwnership('sku'), 'readonly')
  assert.match(productionTableReadOnlyReason('sku', record), /只读.*状态/)
  const help = productionColumnHelpDetails(productionFieldById.get('sku')!, [record], access('super_admin'))!
  assert.match(help.edit, /只读/)
  assert.match(help.values, /状态/)
  assert.doesNotMatch(help.values, /编辑写回/)
  assert.match(help.current, /只读/)
})
