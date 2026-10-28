import assert from 'node:assert/strict'
import test from 'node:test'
import { clampProductionColumnWidth, parseProductionColumnWidths, productionColumnWidthKey } from './productionColumnWidths'

test('invalid saved width data safely falls back to defaults', () => {
  for (const raw of [null, '', '{', 'null', '[]', 'false', '123']) assert.deepEqual(parseProductionColumnWidths(raw), {})
})

test('only recognized fields and finite positive numeric widths are loaded', () => {
  assert.deepEqual(parseProductionColumnWidths(JSON.stringify({ sku: 241.3, image: '180', style: -5, unknown: 300, material: null, __actions: 200 })), { sku: 241, __actions: 200 })
})

test('widths are bounded and action buttons retain their minimum usable space', () => {
  assert.equal(clampProductionColumnWidth('sku', 0), 80)
  assert.equal(clampProductionColumnWidth('sku', 2000), 1000)
  assert.equal(clampProductionColumnWidth('__actions', 90), 112)
  assert.deepEqual(parseProductionColumnWidths('{"sku":10,"image":5000,"__actions":2}'), { sku: 80, image: 1000, __actions: 112 })
})

test('width preference round trips preserve all saved values', () => {
  const widths = { sku: 210, image: 145, remark: 650, __actions: 160 }
  assert.deepEqual(parseProductionColumnWidths(JSON.stringify(widths)), widths)
})

test('width preferences use separate browser keys for different union ids', () => {
  assert.notEqual(productionColumnWidthKey('sales'), productionColumnWidthKey('follower'))
  assert.notEqual(productionColumnWidthKey('sales'), productionColumnWidthKey(null))
  assert.equal(productionColumnWidthKey('a:b'), 'aibj.production-table-widths.v1:a%3Ab')
})
