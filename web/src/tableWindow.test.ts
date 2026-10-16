import assert from 'node:assert/strict'
import test from 'node:test'
import { tableWindowRange, TABLE_WINDOW_OVERSCAN, WORKSPACE_LIST_ROW_HEIGHT } from './tableWindow'

test('windows a tall table around the current scroll position', () => {
  assert.deepEqual(tableWindowRange({
    scrollTop: 0,
    viewportHeight: 400,
    rowCount: 200,
    rowHeight: 40,
  }), {
    start: 0,
    end: Math.ceil(400 / 40) + TABLE_WINDOW_OVERSCAN * 2,
    topPad: 0,
    bottomPad: (200 - (Math.ceil(400 / 40) + TABLE_WINDOW_OVERSCAN * 2)) * 40,
  })

  const mid = tableWindowRange({
    scrollTop: 800,
    viewportHeight: 400,
    rowCount: 200,
    rowHeight: 40,
  })
  assert.equal(mid.start, Math.floor(800 / 40) - TABLE_WINDOW_OVERSCAN)
  assert.equal(mid.end, mid.start + Math.ceil(400 / 40) + TABLE_WINDOW_OVERSCAN * 2)
  assert.equal(mid.topPad, mid.start * 40)
  assert.equal(mid.bottomPad, (200 - mid.end) * 40)
})

test('keeps workspace list rows at 80px and clamps empty or short tables', () => {
  assert.equal(WORKSPACE_LIST_ROW_HEIGHT, 80)
  assert.deepEqual(tableWindowRange({
    scrollTop: 0,
    viewportHeight: 480,
    rowCount: 0,
    rowHeight: WORKSPACE_LIST_ROW_HEIGHT,
  }), { start: 0, end: 0, topPad: 0, bottomPad: 0 })
  assert.deepEqual(tableWindowRange({
    scrollTop: 9_999,
    viewportHeight: 480,
    rowCount: 3,
    rowHeight: WORKSPACE_LIST_ROW_HEIGHT,
  }), { start: 0, end: 3, topPad: 0, bottomPad: 0 })

  const pastEnd = tableWindowRange({
    scrollTop: 20_000,
    viewportHeight: 400,
    rowCount: 200,
    rowHeight: 40,
  })
  const visibleCount = Math.ceil(400 / 40) + TABLE_WINDOW_OVERSCAN * 2
  assert.equal(pastEnd.start, 200 - visibleCount)
  assert.equal(pastEnd.end, 200)
  assert.equal(pastEnd.bottomPad, 0)
})
