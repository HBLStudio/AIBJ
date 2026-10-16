import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizePreviewImages } from './imagePreviewNormalize'

test('normalizePreviewImages wraps a single image and drops empty urls', () => {
  assert.deepEqual(normalizePreviewImages(null), [])
  assert.deepEqual(normalizePreviewImages(undefined), [])
  assert.deepEqual(normalizePreviewImages({ url: '', name: 'empty' }), [])
  assert.deepEqual(normalizePreviewImages({ url: '/a.png', name: 'A' }), [{ url: '/a.png', name: 'A' }])
  assert.deepEqual(normalizePreviewImages([
    { url: '/a.png', name: 'A' },
    { url: '', name: 'skip' },
    { url: '/b.png' },
  ]), [
    { url: '/a.png', name: 'A' },
    { url: '/b.png' },
  ])
})
