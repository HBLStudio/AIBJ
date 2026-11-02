import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultProductionColumnOrder, defaultProductionFrozenFieldIds } from './productionWorkspaceTypes'
import { parseProductionListColumnPreferences, reorderProductionListColumns } from './productionListColumnPreferences'

test('reordering starts from actual frozen order and updates both saved orders', () => {
  const order = ['image', 'mabangOrder', 'sku', 'status', 'hiddenField']
  const frozen = ['sku', 'image', 'mabangOrder']
  const next = reorderProductionListColumns(order, frozen, 'mabangOrder', 'image', false)
  assert.deepEqual(next.order, ['sku', 'mabangOrder', 'image', 'status', 'hiddenField'])
  assert.deepEqual(next.frozen, ['sku', 'mabangOrder', 'image'])
  assert.deepEqual(order, ['image', 'mabangOrder', 'sku', 'status', 'hiddenField'])
  assert.deepEqual(frozen, ['sku', 'image', 'mabangOrder'])
})

test('crossing the frozen boundary preserves membership and all hidden columns', () => {
  const order = ['image', 'mabangOrder', 'sku', 'status', 'hiddenField']
  const frozen = ['sku', 'image']
  assert.deepEqual(reorderProductionListColumns(order, frozen, 'status', 'sku', false), {
    order: ['sku', 'image', 'status', 'mabangOrder', 'hiddenField'], frozen,
  })
  assert.deepEqual(reorderProductionListColumns(order, frozen, 'sku', 'status', true), {
    order: ['image', 'sku', 'mabangOrder', 'status', 'hiddenField'], frozen: ['image', 'sku'],
  })
  for (const [source, target] of [['sku', 'sku'], ['missing', 'sku'], ['sku', 'missing']]) {
    const next = reorderProductionListColumns(order, frozen, source, target, false)
    assert.equal(next.order, order)
    assert.equal(next.frozen, frozen)
  }
})

test('retired CAD column is removed from existing saved preferences', () => {
  const result = parseProductionListColumnPreferences(JSON.stringify({ order: ['cadResult', 'sku', 'sampleResult', 'cadImages'], hidden: ['cadResult'] }))
  assert.equal(result.order.includes('cadResult'), false)
  assert.equal(result.visible.includes('cadResult'), false)
  assert.equal(result.visible.includes('sampleResult'), true)
  assert.equal(result.visible.includes('cadImages'), true)
  assert.deepEqual(result.frozen, defaultProductionFrozenFieldIds)
})

test('missing or corrupt production column preferences show every field', () => {
  for (const raw of [null, '', '{', 'null', '[]', 'false', '123']) {
    const result = parseProductionListColumnPreferences(raw)
    assert.deepEqual(result.order, defaultProductionColumnOrder)
    assert.deepEqual(result.visible, defaultProductionColumnOrder)
    assert.deepEqual(result.frozen, defaultProductionFrozenFieldIds)
  }
})

test('saved production order and hidden fields round-trip before the first persistence effect', () => {
  const result = parseProductionListColumnPreferences(JSON.stringify({ order: ['style', 'sku', 'style', 'obsolete'], hidden: ['style', 'obsolete'] }))
  assert.deepEqual(result.order.slice(0, 2), ['style', 'sku'])
  assert.equal(result.order.length, defaultProductionColumnOrder.length)
  assert.equal(new Set(result.order).size, result.order.length)
  assert.equal(result.visible.includes('style'), false)
  assert.equal(result.visible.includes('sku'), true)
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ order: result.order, hidden: result.order.filter((id) => !result.visible.includes(id)) })), result)
})

test('invalid types and an entirely hidden stale configuration cannot leave an empty table', () => {
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ order: 1, hidden: {} })).visible, defaultProductionColumnOrder)
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ hidden: defaultProductionColumnOrder })).visible, defaultProductionColumnOrder)
})

test('frozen column choices accept valid IDs, deduplicate, and preserve an intentional empty set', () => {
  const configured = parseProductionListColumnPreferences(JSON.stringify({ frozen: ['productionRequirements', 'sku', 'productionRequirements', 'retired'] }))
  assert.deepEqual(configured.frozen, ['productionRequirements', 'sku'])
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ frozen: [] })).frozen, [])
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ frozen: ['retired'] })).frozen, defaultProductionFrozenFieldIds)
})
