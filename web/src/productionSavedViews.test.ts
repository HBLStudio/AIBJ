import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeProductionView, parseProductionSavedViews, productionRolePreset, productionSavedViewsKey } from './productionSavedViews'
import { defaultProductionColumnOrder } from './productionWorkspaceTypes'

test('role presets provide focused columns while retaining all fields in the configurable order', () => {
  const sales = productionRolePreset('sales')
  const follower = productionRolePreset('order_follower')
  assert.deepEqual(sales.visible.slice(0, 4), ['sku', 'image', 'status', 'mabangOrder'])
  assert(sales.visible.includes('productionRequirements'))
  assert(!sales.visible.includes('supplier'))
  assert(follower.visible.includes('followerRequirements'))
  assert(follower.visible.includes('supplier'))
  assert.equal(sales.order.length, defaultProductionColumnOrder.length)
  assert.deepEqual(sales.frozen, ['sku', 'image'])
  assert.equal(productionRolePreset('all').visible.length, defaultProductionColumnOrder.length)
})

test('malformed saved views are ignored and unknown fields or invalid controls are normalized', () => {
  for (const raw of [null, '{', '{}', 'null']) assert.deepEqual(parseProductionSavedViews(raw), [])
  const state = normalizeProductionView({ order: ['retired', 'sku', 'sku'], visible: ['sku', 'retired'], frozen: ['retired'], widths: { sku: 9000, retired: 100 }, status: 'todo', category: 'bad', pageSize: 999, filters: [{ field: 'retired', values: ['x'] }], sort: { field: 'retired', direction: 'desc' } })
  assert.deepEqual(state.visible, ['sku'])
  assert(!state.order.includes('retired'))
  assert.equal(state.widths.sku, 1000)
  assert.deepEqual(state.filters, [])
  assert.equal(state.sort, null)
  assert.equal(state.status, 'all')
  assert.equal(state.pageSize, 10)
  assert.equal(state.category, '')
})

test('saved views deduplicate names, cap records, exclude data and use union-id scoped keys', () => {
  const raw = JSON.stringify([{ id: 'a', name: ' Work ', state: { selectedIds: ['secret'], records: ['data'] } }, { id: 'b', name: 'work', state: {} }, { id: 'c', name: '', state: {} }])
  const result = parseProductionSavedViews(raw)
  assert.equal(result.length, 1)
  assert.equal(result[0].name, 'Work')
  assert(!('selectedIds' in result[0].state))
  assert(!('records' in result[0].state))
  assert.notEqual(productionSavedViewsKey('sales'), productionSavedViewsKey('follower'))
  assert.equal(parseProductionSavedViews(JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: 'view' + i, state: {} })))).length, 20)
})

test('server view order and default metadata survive the account cache', () => {
  const parsed = parseProductionSavedViews(JSON.stringify([{ id: 'default', name: '默认', sortOrder: 3, isDefault: true, state: {} }]))
  assert.equal(parsed[0].sortOrder, 3)
  assert.equal(parsed[0].isDefault, true)
})
