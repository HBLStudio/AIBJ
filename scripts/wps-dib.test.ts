import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

test('DIB fingerprint removes padding, flips bottom-up BGR and ignores alpha', async () => {
  const { fingerprintWpsDib } = await import('./wps-dib')
  for (const bits of [24, 32]) {
    const stride = Math.ceil(bits / 8 * 2 / 4) * 4
    const dib = Buffer.alloc(40 + stride * 2)
    dib.writeUInt32LE(40); dib.writeInt32LE(2, 4); dib.writeInt32LE(2, 8)
    dib.writeUInt16LE(1, 12); dib.writeUInt16LE(bits, 14)
    const rgb = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255])
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      const i = (y * 2 + x) * 3, dest = 40 + (1 - y) * stride + x * bits / 8
      dib[dest] = rgb[i + 2]!; dib[dest + 1] = rgb[i + 1]!; dib[dest + 2] = rgb[i]!
    }
    assert.deepEqual(fingerprintWpsDib(dib), { width: 2, height: 2, sha256: createHash('sha256').update(rgb).digest('hex') })
    dib.writeUInt32LE(3, 16)
    assert.throws(() => fingerprintWpsDib(dib), /位图/)
  }
})

test('WPS BI_BITFIELDS uses explicit standard RGB masks rather than treating masks as pixels', async () => {
  const { fingerprintWpsDib } = await import('./wps-dib')
  const dib = Buffer.alloc(56)
  dib.writeUInt32LE(40); dib.writeInt32LE(1, 4); dib.writeInt32LE(1, 8)
  dib.writeUInt16LE(1, 12); dib.writeUInt16LE(32, 14); dib.writeUInt32LE(3, 16)
  dib.writeUInt32LE(0xff0000, 40); dib.writeUInt32LE(0xff00, 44); dib.writeUInt32LE(0xff, 48)
  dib.set([30, 20, 10, 0], 52)
  assert.deepEqual(fingerprintWpsDib(dib), { width: 1, height: 1, sha256: createHash('sha256').update(Buffer.from([10, 20, 30])).digest('hex') })
  dib.writeUInt32LE(0xf800, 40)
  assert.throws(() => fingerprintWpsDib(dib), /位图/)
})
