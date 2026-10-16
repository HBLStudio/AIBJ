import assert from 'node:assert/strict'
import test from 'node:test'
import {
  IMAGE_HOVER_PREVIEW_SIZE,
  positionImageHoverPreview,
  shouldShowImageHoverPreview,
} from './imageHoverPreview'

const thumb = (left: number, top: number, size = 48) => ({
  left,
  top,
  right: left + size,
  bottom: top + size,
  width: size,
  height: size,
})

test('places the hover preview to the right of a thumbnail when there is room', () => {
  assert.deepEqual(
    positionImageHoverPreview(thumb(100, 200), { width: 1280, height: 800 }),
    { left: 160, top: 64, placement: 'right' },
  )
})

test('places the hover preview to the left when the right edge is too tight', () => {
  assert.deepEqual(
    positionImageHoverPreview(thumb(1100, 200), { width: 1280, height: 800 }),
    { left: 768, top: 64, placement: 'left' },
  )
})

test('clamps the preview to the viewport when the thumbnail is near the top', () => {
  assert.equal(
    positionImageHoverPreview(thumb(100, 10), { width: 1280, height: 800 }).top,
    8,
  )
})

test('clamps the preview to the viewport when the thumbnail is near the bottom', () => {
  assert.equal(
    positionImageHoverPreview(thumb(100, 760), { width: 1280, height: 800 }).top,
    800 - IMAGE_HOVER_PREVIEW_SIZE - 8,
  )
})

test('skips hover preview when the displayed image is already large', () => {
  assert.equal(shouldShowImageHoverPreview({ width: 48, height: 48 }), true)
  assert.equal(shouldShowImageHoverPreview({ width: 72, height: 72 }), true)
  assert.equal(shouldShowImageHoverPreview({ width: 236, height: 236 }), true)
  assert.equal(shouldShowImageHoverPreview({ width: 280, height: 280 }), false)
  assert.equal(shouldShowImageHoverPreview({ width: 400, height: 280 }), false)
})
