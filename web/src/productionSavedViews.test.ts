import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeProductionView, parseProductionSavedViews, productionRolePreset, productionSavedViewsKey, productionViewStateKey } from './productionSavedViews'
import { defaultProductionColumnOrder } from './productionWorkspaceTypes'

test('production views retain all four page sizes and normalize legacy sizes', () => {
  for (const pageSize of [10, 50, 100, 500]) {
    assert.equal(normalizeProductionView({ pageSize }).pageSize, pageSize)
  }
  assert.equal(normalizeProductionView({ pageSize: 20 }).pageSize, 10)
  assert.equal(normalizeProductionView({ pageSize: 200 }).pageSize, 100)
})

test('legacy layouts reveal both timestamps once and subsequent explicit hiding is retained', () => {
  const order = defaultProductionColumnOrder.filter((id) => id !== 'updatedAt')
  const state = normalizeProductionView({ order, visible: ['sku'], frozen: [] })
  assert.deepEqual(state.visible, ['status', 'sku', 'needsProductImages', 'aiGeneratedSku', 'createdAt', 'updatedAt'])
  assert(state.order.includes('updatedAt'))
  const hidden = normalizeProductionView({ ...state, visible: ['sku'] })
  assert.deepEqual(hidden.visible, ['status', 'sku'])
  assert.deepEqual(normalizeProductionView(hidden), hidden)
})

test('role presets provide focused columns while retaining all fields in the configurable order', () => {
  const sales = productionRolePreset('sales')
  const follower = productionRolePreset('order_follower')
  assert.deepEqual(sales.visible.slice(0, 4), ['status', 'sku', 'image', 'mabangOrder'])
  assert(sales.visible.includes('productionRequirements'))
  assert(sales.visible.includes('aiGeneratedSku'))
  assert(!sales.visible.includes('supplier'))
  assert(follower.visible.includes('followerRequirements'))
  assert(follower.visible.includes('aiGeneratedSku'))
  assert(follower.visible.includes('supplier'))
  assert(sales.visible.includes('businessSku'))
  assert(follower.visible.includes('followerSku'))
  const handoff = productionRolePreset('handoff')
  for (const field of ['status', 'sampleImages', 'finalConfirmationImages', 'orderQuantity']) assert(handoff.visible.includes(field))
  assert.equal(handoff.visible.includes('orderStatus'), false)
  assert.equal(handoff.order.length, defaultProductionColumnOrder.length)
  assert.equal(sales.order.length, defaultProductionColumnOrder.length)
  assert.deepEqual(sales.frozen, ['status', 'sku', 'image'])
  assert.equal(productionRolePreset('all').visible.length, defaultProductionColumnOrder.length)
})

test('malformed saved views are ignored and unknown fields or invalid controls are normalized', () => {
  for (const raw of [null, '{', '{}', 'null']) assert.deepEqual(parseProductionSavedViews(raw), [])
  const state = normalizeProductionView({ order: ['retired', 'sku', 'sku'], visible: ['sku', 'retired'], frozen: ['retired'], widths: { sku: 9000, retired: 100 }, status: 'todo', category: 'bad', pageSize: 999, filters: [{ field: 'retired', values: ['x'] }], sort: { field: 'retired', direction: 'desc' } })
  assert.deepEqual(state.visible, ['status', 'sku', 'needsProductImages', 'aiGeneratedSku', 'pushedAt'])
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

test('legacy 已完成 saved views still include all completed outcomes', () => {
  assert.equal(normalizeProductionView({ status: 'done' }).status, 'done')
  assert.equal(normalizeProductionView({ status: 'inbound' }).status, 'inbound')
  assert.equal(normalizeProductionView({ status: 'returned' }).status, 'returned')
})

test('retired creation labor fee is stripped from old column preferences and personal views', () => {
  const state = normalizeProductionView({
    order: ['confirmedLaborFee', 'sku', 'laborFlow'], visible: ['sku', 'confirmedLaborFee', 'laborFlow'],
    frozen: ['sku', 'confirmedLaborFee'], widths: { confirmedLaborFee: 200, sku: 220 },
    filters: [{ field: 'confirmedLaborFee', values: ['6.5'] }, { field: 'laborFlow', values: ['是'] }],
    sort: { field: 'confirmedLaborFee', direction: 'desc' },
  })
  assert.equal(state.order.includes('confirmedLaborFee'), false)
  assert.deepEqual(state.visible, ['status', 'sku', 'needsProductImages', 'laborFlow', 'aiGeneratedSku', 'pushedAt'])
  assert.deepEqual(state.frozen, ['status', 'sku'])
  assert.deepEqual(state.widths, { sku: 220 })
  assert.deepEqual(state.filters, [{ field: 'laborFlow', values: ['是'] }])
  assert.equal(state.sort, null)
})

test('personal views restore the required image choice without changing filters or other columns', () => {
  const legacy = { order: ['sku', 'orderQuantity', 'needsMold', 'needsProductImages'], visible: ['sku', 'orderQuantity', 'needsMold'], query: 'SC98', frozen: ['sku'], sorts: [{ field: 'sku', direction: 'asc' }] }
  const state = normalizeProductionView(legacy)
  assert.deepEqual(state.visible, ['status', 'sku', 'orderQuantity', 'needsProductImages', 'needsMold', 'aiGeneratedSku', 'pushedAt'])
  assert.equal(state.query, legacy.query)
  assert.deepEqual(state.sorts, legacy.sorts)
  assert.deepEqual(state.frozen, ['status', 'sku'])
  assert(!normalizeProductionView({ ...state, visible: legacy.visible }).visible.includes('needsProductImages'))
})

test('view adjustment detection compares all persisted preferences and ignores business state', () => {
  const baseline = productionRolePreset('sales')
  const key = productionViewStateKey(baseline)
  for (const changes of [
    { order: [...baseline.order].reverse() }, { visible: ['sku'] }, { frozen: ['sku'] },
    { widths: { sku: 200 } }, { query: 'changed' }, { status: 'done' }, { category: 'bulk' },
    { filters: [{ field: 'sku', values: ['x'] }] }, { sorts: [{ field: 'sku', direction: 'asc' }] }, { pageSize: 50 },
  ]) assert.notEqual(productionViewStateKey({ ...baseline, ...changes }), key)
  assert.equal(productionViewStateKey({ ...baseline, records: [{}], selectedIds: ['row'], page: 2 }), key)
  assert.equal(productionViewStateKey({ ...baseline, widths: { sku: 160 } }), key)
  assert.equal(productionViewStateKey({ ...baseline, widths: { sku: 200, image: 120 } }), productionViewStateKey({ ...baseline, widths: { image: 120, sku: 200 } }))
})
