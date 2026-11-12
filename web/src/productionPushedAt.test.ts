import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultProductionColumnOrder, type ProductionListRecord } from './productionWorkspaceTypes'
import { normalizeProductionView } from './productionSavedViews'
import { parseProductionListColumnPreferences } from './productionListColumnPreferences'
import { productionCellDisplayValue } from './productionSkuDisplay'
import { productionCellEditor } from './productionTableEditing'
import { productionColumnHelpSummary } from './productionColumnHelpSummary'

test('old local and server layouts reveal push time once; explicit hiding survives normalization', () => {
  const order = defaultProductionColumnOrder.filter(id => id !== 'pushedAt')
  const local = parseProductionListColumnPreferences(JSON.stringify({ order, hidden: ['pushedAt', 'remark'] }))
  assert.ok(local.visible.includes('pushedAt'))
  assert.ok(!local.visible.includes('remark'))
  const remote = normalizeProductionView({ order, visible: ['sku'] })
  assert.ok(remote.visible.includes('pushedAt'))
  assert.ok(!remote.visible.includes('remark'))
  const hidden = { ...remote, visible: remote.visible.filter(id => id !== 'pushedAt') }
  assert.ok(!normalizeProductionView(hidden).visible.includes('pushedAt'))
  assert.ok(!normalizeProductionView(normalizeProductionView(hidden)).visible.includes('pushedAt'))
})

test('push time stays readonly for all identities and displays/copies Beijing time with missing placeholder', () => {
  const record = { status: '待指派跟单员', salesperson: { unionId: 'me' }, handler: { unionId: 'me' }, pushedAt: '2026-11-12T02:03:04Z' } as ProductionListRecord
  assert.equal(productionCellDisplayValue('pushedAt', record), '2026-11-12 10:03:04')
  assert.equal(productionCellDisplayValue('pushedAt', { ...record, pushedAt: null }), '—')
  for (const role of ['sales', 'order_follower', 'super_admin', 'production_reader']) {
    assert.equal(productionCellEditor('pushedAt', record, { roleCodes: [role], unionId: 'me', permissions: {
      createManual: true, editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'],
    } }), null)
  }
  const help = productionColumnHelpSummary('pushedAt')!
  assert.equal(help.owner, 'readonly')
  assert.deepEqual(help.editors, ['双方均不可编辑'])
})
