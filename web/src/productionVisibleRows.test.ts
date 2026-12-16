import assert from 'node:assert/strict'
import test from 'node:test'
import { productionVisibleRows, productionWindowAllowed, productionWindowItems } from './productionVisibleRows'

test('focused checkbox stays in order above or below the viewport without changing variable row heights', () => {
  const heights = [56.5, 80, 168, 56, 100, 80.25, 240]
  const records = heights.map((_, index) => ({ id: String(index) }))
  const sizes = new Map(records.map((record, index) => [record.id, heights[index]]))
  const range = productionVisibleRows({ heights, scrollTop: 150, viewportHeight: 200, overscan: 0 })
  for (const pinned of [null, '0', '1', '2', '4', '5', '6', 'missing']) {
    const items = productionWindowItems(records, range, sizes, pinned)
    const expected = records.flatMap((record, index) => record.id === pinned || index >= range.start && index < range.end ? [index] : [])
    assert.deepEqual(items.filter((item) => typeof item === 'number'), expected)
    let offset = 0
    for (const item of items) {
      if (typeof item === 'number') assert.equal(offset, heights.slice(0, item).reduce((sum, height) => sum + height, 0))
      offset += typeof item === 'number' ? heights[item] : item.height
    }
    assert.equal(offset, heights.reduce((sum, height) => sum + height, 0))
  }
})

test('uses cumulative variable heights, including a temporarily expanded text editor', () => {
  assert.deepEqual(productionVisibleRows({
    heights: [56, 168, 80, 600, 56], scrollTop: 230, viewportHeight: 100, overscan: 0,
  }), { start: 2, end: 4, topPad: 224, bottomPad: 56 })
})

test('does not skip the tall row containing the viewport or include an exact end boundary', () => {
  assert.deepEqual(productionVisibleRows({
    heights: [56, 600, 80], scrollTop: 100, viewportHeight: 100, overscan: 0,
  }), { start: 1, end: 2, topPad: 56, bottomPad: 80 })
  assert.deepEqual(productionVisibleRows({
    heights: [56, 168, 80], scrollTop: 56, viewportHeight: 168, overscan: 0,
  }), { start: 1, end: 2, topPad: 56, bottomPad: 80 })
})

test('overscans real rows and retains the total height at the middle and end', () => {
  assert.deepEqual(productionVisibleRows({
    heights: [56, 168, 80, 600, 56], scrollTop: 230, viewportHeight: 100, overscan: 1,
  }), { start: 1, end: 5, topPad: 56, bottomPad: 0 })
  assert.deepEqual(productionVisibleRows({
    heights: [56, 168, 80, 600, 56], scrollTop: 9999, viewportHeight: 100, overscan: 1,
  }), { start: 3, end: 5, topPad: 304, bottomPad: 0 })
})

test('empty data and unavailable viewport safely return complete rows', () => {
  assert.deepEqual(productionVisibleRows({ heights: [], scrollTop: 0, viewportHeight: 800 }), { start: 0, end: 0, topPad: 0, bottomPad: 0 })
  for (const viewportHeight of [0, -1, Number.NaN]) {
    assert.deepEqual(productionVisibleRows({ heights: [56, 80], scrollTop: 800, viewportHeight }), { start: 0, end: 2, topPad: 0, bottomPad: 0 })
  }
})

test('unavailable or invalid row measurements disable trimming instead of losing records', () => {
  for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(productionVisibleRows({
      heights: [80, invalid, 80], scrollTop: 160, viewportHeight: 80,
    }), { start: 0, end: 3, topPad: 0, bottomPad: 0 })
  }
})

test('fractional browser heights preserve the exact total without rounding each row', () => {
  assert.deepEqual(productionVisibleRows({
    heights: [56.5, 80.25, 168.5, 80.75], scrollTop: 136.75, viewportHeight: 168.5, overscan: 0,
  }), { start: 2, end: 3, topPad: 136.75, bottomPad: 80.75 })
})

test('changed measurements move boundaries instead of reusing a uniform height estimate', () => {
  const input = { scrollTop: 160, viewportHeight: 80, overscan: 0 }
  assert.equal(productionVisibleRows({ ...input, heights: [80, 80, 80, 80] }).start, 2)
  assert.equal(productionVisibleRows({ ...input, heights: [80, 168, 80, 80] }).start, 1)
})

test('large 50-row page mounts nearby rows while preserving offscreen height', () => {
  const result = productionVisibleRows({ heights: Array(50).fill(80), scrollTop: 1600, viewportHeight: 640 })
  assert.deepEqual(result, { start: 16, end: 32, topPad: 1280, bottomPad: 1440 })
  assert.equal(result.end - result.start, 16)
})

test('small pages and operations requiring the complete DOM never window', () => {
  assert.equal(productionWindowAllowed(50, 50, false), true)
  assert.equal(productionWindowAllowed(50, 20, false), false)
  assert.equal(productionWindowAllowed(20, 50, false), false)
  assert.equal(productionWindowAllowed(50, 50, true), false)
})
