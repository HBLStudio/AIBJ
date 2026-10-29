import assert from 'node:assert/strict'
import test from 'node:test'
import { productionSelectionScrollSpeed } from './useProductionSelectionAutoscroll'

test('drag scroll speed points toward the nearest edge and is bounded', () => {
  assert.equal(productionSelectionScrollSpeed(200, 100, 300), 0)
  assert.ok(productionSelectionScrollSpeed(105, 100, 300) < 0)
  assert.ok(productionSelectionScrollSpeed(295, 100, 300) > 0)
  assert.equal(productionSelectionScrollSpeed(-1000, 100, 300), -18)
  assert.equal(productionSelectionScrollSpeed(2000, 100, 300), 18)
  assert.equal(productionSelectionScrollSpeed(100, 100, 100), 0)
})
