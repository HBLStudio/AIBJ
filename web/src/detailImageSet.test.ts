import assert from 'node:assert/strict'
import test from 'node:test'
import { imageCountLabel, imagesForPreview, wrapImageIndex } from './detailImageSet'

test('wraps image indexes around the current set', () => {
  assert.equal(wrapImageIndex(0, 3), 0)
  assert.equal(wrapImageIndex(2, 3), 2)
  assert.equal(wrapImageIndex(3, 3), 0)
  assert.equal(wrapImageIndex(-1, 3), 2)
  assert.equal(wrapImageIndex(1.8, 3), 1)
  assert.equal(wrapImageIndex(Number.NaN, 3), 0)
  assert.equal(wrapImageIndex(0, 0), 0)
})

test('labels the current image without overflowing the set', () => {
  assert.equal(imageCountLabel(0, 2), '1 / 2')
  assert.equal(imageCountLabel(4, 3), '2 / 3')
  assert.equal(imageCountLabel(0, 0), '')
})

test('prefers the full image array and falls back to a single url', () => {
  assert.deepEqual(imagesForPreview([{ url: '/a.png', name: 'A' }, { url: '/b.png', name: 'B' }], '/first.png', '产品图片'), [
    { url: '/a.png', name: 'A' },
    { url: '/b.png', name: 'B' },
  ])
  assert.deepEqual(imagesForPreview([], '/first.png', '产品图片'), [{ url: '/first.png', name: '产品图片' }])
  assert.deepEqual(imagesForPreview(undefined, null, '产品图片'), [])
})
