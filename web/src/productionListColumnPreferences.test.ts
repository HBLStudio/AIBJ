import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultProductionColumnOrder, defaultProductionFrozenFieldIds } from './productionWorkspaceTypes'
import { parseProductionListColumnPreferences, reorderProductionListColumns } from './productionListColumnPreferences'

test('reordering starts from actual frozen order and updates both saved orders', () => {
  const order = ['image', 'mabangOrder', 'sku', 'status', 'hiddenField']
  const frozen = ['sku', 'image', 'mabangOrder']
  const next = reorderProductionListColumns(order, frozen, 'mabangOrder', 'image', false)
  assert.deepEqual(next.order, ['status', 'sku', 'mabangOrder', 'image', 'hiddenField'])
  assert.deepEqual(next.frozen, ['status', 'sku', 'mabangOrder', 'image'])
  assert.deepEqual(order, ['image', 'mabangOrder', 'sku', 'status', 'hiddenField'])
  assert.deepEqual(frozen, ['sku', 'image', 'mabangOrder'])
})

test('crossing the frozen boundary preserves membership and all hidden columns', () => {
  const order = ['image', 'mabangOrder', 'sku', 'status', 'hiddenField']
  const frozen = ['sku', 'image']
  assert.deepEqual(reorderProductionListColumns(order, frozen, 'status', 'sku', false), { order, frozen })
  assert.deepEqual(reorderProductionListColumns(order, frozen, 'sku', 'status', true), {
    order: ['status', 'image', 'sku', 'mabangOrder', 'hiddenField'], frozen: ['status', 'image', 'sku'],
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
  assert.deepEqual(result.order.slice(0, 3), ['status', 'style', 'sku'])
  assert.equal(result.order.length, defaultProductionColumnOrder.length)
  assert.equal(new Set(result.order).size, result.order.length)
  assert.equal(result.visible.includes('style'), false)
  assert.equal(result.visible.includes('sku'), true)
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ order: result.order, hidden: result.order.filter((id) => !result.visible.includes(id)) })), result)
})

test('invalid types and an entirely hidden stale configuration cannot leave an empty table', () => {
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ order: 1, hidden: {} })).visible, defaultProductionColumnOrder)
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ hidden: defaultProductionColumnOrder })).visible, ['status', 'needsProductImages', 'aiGeneratedSku'])
})

test('old layouts restore the image choice beside a visible workflow column while new hiding persists', () => {
  const legacy = { order: ['sku', 'orderQuantity', 'remark', 'needsProductImages'], hidden: ['remark', 'needsProductImages'], frozen: ['sku'] }
  const restored = parseProductionListColumnPreferences(JSON.stringify(legacy))
  assert.deepEqual(restored.visible.slice(0, 4), ['status', 'sku', 'orderQuantity', 'needsProductImages'])
  assert.deepEqual(restored.frozen, ['status', 'sku'])
  assert(!restored.visible.includes('remark'))
  const saved = parseProductionListColumnPreferences(JSON.stringify({ ...legacy, order: restored.order, requiredColumnsVersion: restored.requiredColumnsVersion }))
  assert(!saved.visible.includes('needsProductImages'))
})

test('legacy layouts reveal AI-generated SKU once while keeping their existing hidden fields', () => {
  const result = parseProductionListColumnPreferences(JSON.stringify({
    requiredColumnsVersion: 1,
    order: ['status', 'productionRequirements', 'followerRequirements', 'needsProductImages'],
    hidden: ['aiGeneratedSku', 'needsProductImages'],
  }))
  assert.ok(result.visible.includes('aiGeneratedSku'))
  assert.equal(result.visible.includes('needsProductImages'), false)
  assert.deepEqual(result.order.slice(result.order.indexOf('productionRequirements'), result.order.indexOf('aiGeneratedSku') + 1), [
    'productionRequirements', 'followerRequirements', 'aiGeneratedSku',
  ])
})

test('version-two layouts migrate the former generated-requirements column to AI-generated SKU', () => {
  const result = parseProductionListColumnPreferences(JSON.stringify({
    requiredColumnsVersion: 2,
    order: ['status', 'productionRequirements', 'aiProductionRequirements', 'followerRequirements'],
    hidden: ['aiProductionRequirements'],
  }))
  assert.ok(result.visible.includes('aiGeneratedSku'))
  assert.ok(!result.order.includes('aiProductionRequirements'))
  assert.equal(result.visible.includes('followerRequirements'), true)
  assert.ok(result.order.indexOf('aiGeneratedSku') > result.order.indexOf('followerRequirements'))
})

test('frozen column choices deduplicate and always retain the leading status', () => {
  const configured = parseProductionListColumnPreferences(JSON.stringify({ frozen: ['productionRequirements', 'sku', 'productionRequirements', 'retired'] }))
  assert.deepEqual(configured.frozen, ['status', 'productionRequirements', 'sku'])
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ frozen: [] })).frozen, ['status'])
  assert.deepEqual(parseProductionListColumnPreferences(JSON.stringify({ frozen: ['retired'] })).frozen, defaultProductionFrozenFieldIds)
})
