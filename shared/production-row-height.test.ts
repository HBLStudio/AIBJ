import test from 'node:test'
import assert from 'node:assert/strict'
import { productionRowHeight } from './production-row-height.js'

test('production rows have one shared default and bounded integer heights', () => {
  for (const value of [undefined, null, '120', NaN, Infinity, {}]) assert.equal(productionRowHeight(value), 80)
  assert.equal(productionRowHeight(55), 56)
  assert.equal(productionRowHeight(80.6), 81)
  assert.equal(productionRowHeight(600), 600)
  assert.equal(productionRowHeight(999), 600)
})
