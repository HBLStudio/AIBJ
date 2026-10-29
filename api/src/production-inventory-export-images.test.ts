import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { combineProductionInventoryImages } from './production-inventory-export-images.js'

test('inventory export combines product, logo and CAD attachments into one PNG', async () => {
  const colors = ['#e66', '#6c6', '#66e']
  const buffers = await Promise.all(colors.map((background) => sharp({ create: { width: 20, height: 20, channels: 4, background } }).png().toBuffer()))
  const result = await combineProductionInventoryImages(
    [{ fileToken: 'product' }, { fileToken: 'logo' }, { fileToken: 'cad' }].map((ref) => [ref]),
    async (ref) => buffers[['product', 'logo', 'cad'].indexOf(ref.fileToken)]!,
  )
  assert.equal(result?.extension, 'png')
  assert.ok(result?.buffer.length)
  const metadata = await sharp(result!.buffer).metadata()
  assert.deepEqual({ width: metadata.width, height: metadata.height }, { width: 1200, height: 720 })
})
