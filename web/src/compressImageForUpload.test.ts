import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compressImageForUpload,
  compressImagesForUpload,
  IMAGE_UPLOAD_MAX_EDGE,
  IMAGE_UPLOAD_SKIP_UNDER_BYTES,
} from './compressImageForUpload'

function fakeBitmap(width: number, height: number): ImageBitmap {
  return { width, height, close() {} } as ImageBitmap
}

test('skips files that are already small or not compressible', async () => {
  const small = new File([new Uint8Array(8)], 'tiny.png', { type: 'image/png' })
  assert.equal(await compressImageForUpload(small), small)

  const gif = new File([new Uint8Array(IMAGE_UPLOAD_SKIP_UNDER_BYTES + 1)], 'anim.gif', { type: 'image/gif' })
  assert.equal(await compressImageForUpload(gif), gif)
})

test('re-encodes oversized photos to a smaller jpeg without changing caller files', async () => {
  const original = new File([new Uint8Array(IMAGE_UPLOAD_SKIP_UNDER_BYTES + 12)], 'phone.PNG', { type: 'image/png' })
  const encoded = new Blob([new Uint8Array(80)], { type: 'image/jpeg' })
  const file = await compressImageForUpload(original, {
    createBitmap: async () => fakeBitmap(4000, 3000),
    encodeJpeg: async (_bitmap, width, height) => {
      assert.equal(width, IMAGE_UPLOAD_MAX_EDGE)
      assert.equal(height, 1440)
      return encoded
    },
  })
  assert.notEqual(file, original)
  assert.equal(file.name, 'phone.jpg')
  assert.equal(file.type, 'image/jpeg')
  assert.equal(file.size, 80)
})

test('keeps the original when decoding fails or the result is not smaller', async () => {
  const original = new File([new Uint8Array(IMAGE_UPLOAD_SKIP_UNDER_BYTES + 4)], 'shot.jpg', { type: 'image/jpeg' })
  assert.equal(await compressImageForUpload(original, {
    createBitmap: async () => { throw new Error('heic_unsupported') },
  }), original)

  assert.equal(await compressImageForUpload(original, {
    createBitmap: async () => fakeBitmap(800, 600),
    encodeJpeg: async () => new Blob([new Uint8Array(original.size + 8)], { type: 'image/jpeg' }),
  }), original)
})

test('does not re-encode bitmaps smaller than the product-image minimum edge', async () => {
  const original = new File([new Uint8Array(IMAGE_UPLOAD_SKIP_UNDER_BYTES + 4)], 'tiny.jpg', { type: 'image/jpeg' })
  assert.equal(await compressImageForUpload(original, {
    createBitmap: async () => fakeBitmap(1, 1),
    encodeJpeg: async () => {
      throw new Error('should_not_encode')
    },
  }), original)
})

test('compresses a list of upload files independently', async () => {
  const small = new File([new Uint8Array(8)], 'tiny.png', { type: 'image/png' })
  const large = new File([new Uint8Array(IMAGE_UPLOAD_SKIP_UNDER_BYTES + 12)], 'phone.PNG', { type: 'image/png' })
  const encoded = new Blob([new Uint8Array(80)], { type: 'image/jpeg' })
  const files = await compressImagesForUpload([small, large], {
    createBitmap: async () => fakeBitmap(4000, 3000),
    encodeJpeg: async () => encoded,
  })
  assert.equal(files[0], small)
  assert.equal(files[1]?.name, 'phone.jpg')
  assert.equal(files[1]?.type, 'image/jpeg')
})
