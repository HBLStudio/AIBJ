import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeLaborListExportBmp } from './labor-list-export-bmp.js'

// Synthetic pixels with the four distinct header layouts observed in the eight
// original attachments. No business image, token or original filename is stored.
function observedBmp(width: number, height: number, declaredPixels: number) {
  const stride = Math.ceil(width * 24 / 32) * 4
  const buffer = Buffer.alloc(54 + stride * height)
  buffer.write('BM')
  buffer.writeUInt32LE(buffer.length, 2)
  buffer.writeUInt32LE(54, 10)
  buffer.writeUInt32LE(40, 14)
  buffer.writeInt32LE(width, 18)
  buffer.writeInt32LE(height, 22)
  buffer.writeUInt16LE(1, 26)
  buffer.writeUInt16LE(24, 28)
  buffer.writeUInt32LE(declaredPixels, 34)
  return buffer
}

test('observed 24-bit BI_RGB headers including zero pixel-byte declaration decode successfully', () => {
  const layouts = [
    { width: 2376, height: 1523, bytes: 10855998, declaredPixels: 10855944 },
    { width: 2032, height: 1523, bytes: 9284262, declaredPixels: 9284208 },
    { width: 3200, height: 2400, bytes: 23040054, declaredPixels: 0 },
    { width: 1803, height: 1543, bytes: 8350770, declaredPixels: 8350716 },
  ]
  for (const layout of layouts) {
    const input = observedBmp(layout.width, layout.height, layout.declaredPixels)
    assert.equal(input.length, layout.bytes)
    const decoded = decodeLaborListExportBmp(input)
    assert.deepEqual([decoded.width, decoded.height, decoded.channels], [layout.width, layout.height, 4])
    assert.equal(decoded.buffer.length, layout.width * layout.height * 4)
    assert.deepEqual([...decoded.buffer.subarray(0, 4)], [0, 0, 0, 255])
    assert.deepEqual([...decoded.buffer.subarray(-4)], [0, 0, 0, 255])
  }
})

test('zero pixel-byte declaration does not permit truncated bitmap data or conflicting nonzero length', () => {
  const input = observedBmp(3, 2, 0)
  assert.throws(() => decodeLaborListExportBmp(input.subarray(0, -1)), /unsupported_or_invalid_bmp/)
  input.writeUInt32LE(1, 34)
  assert.throws(() => decodeLaborListExportBmp(input), /unsupported_or_invalid_bmp/)
})
