import assert from 'node:assert/strict'
import test from 'node:test'
import { popupMenuPosition } from './popupMenuPosition'

test('opens below the trigger when there is enough room', () => {
  assert.deepEqual(
    popupMenuPosition(
      { left: 100, top: 200, bottom: 236 },
      { width: 1280, height: 800 },
      { menuWidth: 240, preferredHeight: 280 },
    ),
    { left: 100, top: 240, maxHeight: 280, placement: 'below' },
  )
})

test('opens above the trigger when remaining space below is too small', () => {
  assert.deepEqual(
    popupMenuPosition(
      { left: 400, top: 620, bottom: 656 },
      { width: 1280, height: 720 },
      { menuWidth: 240, preferredHeight: 280 },
    ),
    { left: 400, bottom: 104, maxHeight: 280, placement: 'above' },
  )
})

test('caps height to remaining space instead of overflowing the viewport', () => {
  assert.deepEqual(
    popupMenuPosition(
      { left: 20, top: 80, bottom: 116 },
      { width: 400, height: 200 },
      { menuWidth: 240, preferredHeight: 280 },
    ),
    { left: 20, top: 120, maxHeight: 72, placement: 'below' },
  )
})

test('keeps the menu inside the viewport when the trigger is near the right edge', () => {
  assert.deepEqual(
    popupMenuPosition(
      { left: 1200, top: 40, bottom: 76 },
      { width: 1280, height: 800 },
      { menuWidth: 240, preferredHeight: 280 },
    ),
    { left: 1032, top: 80, maxHeight: 280, placement: 'below' },
  )
})
