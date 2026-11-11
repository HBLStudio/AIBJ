import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { prepareLaborListExportImage } from './labor-list-export-images.js'

// Real uncompressed Windows BMP with padded rows, not a renamed PNG.
function bmp(bits: number, topDown = false, width = 3, height = 2) {
  const palette = bits <= 8 ? 2 : 0
  const stride = Math.ceil(width * bits / 32) * 4
  const offset = 54 + palette * 4
  const buffer = Buffer.alloc(offset + stride * height)
  buffer.write('BM')
  buffer.writeUInt32LE(buffer.length, 2)
  buffer.writeUInt32LE(offset, 10)
  buffer.writeUInt32LE(40, 14)
  buffer.writeInt32LE(width, 18)
  buffer.writeInt32LE(topDown ? -height : height, 22)
  buffer.writeUInt16LE(1, 26)
  buffer.writeUInt16LE(bits, 28)
  buffer.writeUInt32LE(stride * height, 34)
  if (palette) {
    buffer.writeUInt32LE(palette, 46)
    buffer[54 + 2] = 255
    buffer[58 + 1] = 255
  }
  for (let y = 0; y < height; y++) {
    const row = offset + (topDown ? y : height - 1 - y) * stride
    for (let x = 0; x < width; x++) {
      if (bits === 24 || bits === 32) {
        buffer[row + x * (bits / 8) + (y ? 1 : 2)] = 255
      } else if (bits === 8) buffer[row + x] = y
      else if (bits === 4) buffer[row + Math.floor(x / 2)] |= y << (x % 2 ? 0 : 4)
      else buffer[row] |= y << (7 - x)
    }
  }
  return buffer
}

test('supported image formats produce bounded proportional JPEG previews', async () => {
  const source = sharp({ create: { width: 640, height: 320, channels: 4, background: '#008000' } })
  for (const format of ['jpeg', 'png', 'gif', 'webp'] as const) {
    const preview = await prepareLaborListExportImage(await source.clone().toFormat(format).toBuffer())
    const metadata = await sharp(preview.buffer).metadata()
    assert.equal(metadata.format, 'jpeg')
    assert.deepEqual([preview.width, preview.height], [320, 160])
  }
  const small = await prepareLaborListExportImage(await source.clone().resize(16, 8).png().toBuffer())
  assert.deepEqual([small.width, small.height], [16, 8])
})

test('real 24/32bit and 1/4/8bit palette BMP preserve row orientation and colors', async () => {
  for (const bits of [1, 4, 8, 24, 32]) {
    for (const topDown of [false, true]) {
      const preview = await prepareLaborListExportImage(bmp(bits, topDown))
      const pixels = await sharp(preview.buffer).ensureAlpha().raw().toBuffer()
      assert.deepEqual([preview.width, preview.height], [3, 2])
      for (const [start, expected] of [[0, [255, 0, 0, 255]], [12, [0, 255, 0, 255]]] as const) {
        assert.ok(expected.every((channel, i) => Math.abs(pixels[start + i]! - channel) <= 20))
      }
    }
  }
})

test('transparent images flatten onto white in JPEG output', async () => {
  const input = await sharp({ create: { width: 10, height: 10, channels: 4, background: '#00000000' } }).png().toBuffer()
  const image = await prepareLaborListExportImage(input)
  const { data, info } = await sharp(image.buffer).raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.channels, 3)
  assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255])
})

test('image input guards reject empty, oversized, truncated, compressed and invalid BMP', async () => {
  const truncated = bmp(24).subarray(0, 55)
  const overlap = bmp(8); overlap.writeUInt32LE(54, 10)
  const compressed = bmp(24); compressed.writeUInt32LE(1, 30)
  const dimensions = bmp(24); dimensions.writeInt32LE(40_000_001, 18)
  const invalidIndex = bmp(8); invalidIndex[invalidIndex.readUInt32LE(10)] = 3
  const wrongSize = bmp(24); wrongSize.writeUInt32LE(54, 2)
  const planes = bmp(24); planes.writeUInt16LE(2, 26)
  const zeroWidth = bmp(24); zeroWidth.writeInt32LE(0, 18)
  for (const buffer of [
    Buffer.alloc(0), Buffer.alloc(32 * 1024 * 1024 + 1), Buffer.from('invalid image'),
    truncated, overlap, compressed, dimensions, invalidIndex, wrongSize, planes, zeroWidth,
  ]) {
    await assert.rejects(prepareLaborListExportImage(buffer), { code: 'image_failed' })
  }
})

test('actual historical 3200x2400 BMP fits the existing 32 MiB attachment limit', async () => {
  const original = bmp(24, false, 3200, 2400)
  original.writeUInt32LE(0, 34)
  assert.equal(original.length, 23_040_054)
  const preview = await prepareLaborListExportImage(original)
  assert.deepEqual([preview.width, preview.height], [320, 240])
})

test('exactly 32 MiB valid BMP is accepted; excessive decoded pixels are refused', async () => {
  const exact = Buffer.alloc(32 * 1024 * 1024)
  bmp(24).copy(exact)
  exact.writeUInt32LE(exact.length, 2)
  assert.equal((await prepareLaborListExportImage(exact)).width, 3)
  const huge = await sharp({
    create: { width: 6400, height: 6400, channels: 3, background: '#000000' },
  }).png().toBuffer()
  await assert.rejects(prepareLaborListExportImage(huge), { code: 'image_failed' })
})
