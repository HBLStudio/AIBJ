import assert from 'node:assert/strict'
import test from 'node:test'
import { assertImageUploadNotTooSmall, isImageUploadTooSmall, readImageDimensions } from './image-dimensions.js'
import { MIN_IMAGE_UPLOAD_BYTES, MIN_IMAGE_UPLOAD_EDGE } from './upload-limits.js'
import { makeJpegSof, makePng, ONE_BY_ONE_PNG } from './test-image-bytes.js'

function gif(width: number, height: number) {
  const bytes = Buffer.from('GIF89a______', 'ascii')
  bytes.writeUInt16LE(width, 6)
  bytes.writeUInt16LE(height, 8)
  return bytes
}

function webpVp8x(width: number, height: number) {
  const payload = Buffer.alloc(10)
  const w = width - 1
  const h = height - 1
  payload[4] = w & 0xff
  payload[5] = (w >> 8) & 0xff
  payload[6] = (w >> 16) & 0xff
  payload[7] = h & 0xff
  payload[8] = (h >> 8) & 0xff
  payload[9] = (h >> 16) & 0xff
  const vp8x = Buffer.concat([Buffer.from('VP8X'), Buffer.from([10, 0, 0, 0]), payload])
  const size = Buffer.alloc(4)
  size.writeUInt32LE(4 + vp8x.length)
  return Buffer.concat([Buffer.from('RIFF'), size, Buffer.from('WEBP'), vp8x])
}

test('reads PNG JPEG GIF WEBP header dimensions', () => {
  assert.deepEqual(readImageDimensions(ONE_BY_ONE_PNG), { width: 1, height: 1 })
  assert.deepEqual(readImageDimensions(makePng(32, 48)), { width: 32, height: 48 })
  assert.deepEqual(readImageDimensions(makeJpegSof(1, 1)), { width: 1, height: 1 })
  assert.deepEqual(readImageDimensions(makeJpegSof(1920, 1080)), { width: 1920, height: 1080 })
  assert.deepEqual(readImageDimensions(gif(64, 32)), { width: 64, height: 32 })
  assert.deepEqual(readImageDimensions(webpVp8x(80, 40)), { width: 80, height: 40 })
  assert.equal(readImageDimensions(Buffer.from('not-an-image')), null)
})

test('rejects decoded images below the minimum edge and tiny unknown bytes', () => {
  assert.equal(isImageUploadTooSmall(ONE_BY_ONE_PNG), true)
  assert.equal(isImageUploadTooSmall(makeJpegSof(1, 1)), true)
  assert.equal(isImageUploadTooSmall(makePng(MIN_IMAGE_UPLOAD_EDGE - 1, 64)), true)
  assert.equal(isImageUploadTooSmall(makePng(MIN_IMAGE_UPLOAD_EDGE, MIN_IMAGE_UPLOAD_EDGE)), false)
  assert.equal(isImageUploadTooSmall(Buffer.alloc(MIN_IMAGE_UPLOAD_BYTES - 1, 7)), true)
  assert.equal(isImageUploadTooSmall(Buffer.alloc(MIN_IMAGE_UPLOAD_BYTES, 7)), false)
  assert.throws(() => assertImageUploadNotTooSmall(ONE_BY_ONE_PNG), /image_too_small/)
})
