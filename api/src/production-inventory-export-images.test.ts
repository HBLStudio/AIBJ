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

test('inventory export loads every product image while retaining the first logo and CAD images', async () => {
  const refs = [
    { fileToken: 'product-1' },
    { fileToken: 'product-2' },
    { fileToken: 'product-3' },
    { fileToken: 'logo-1' },
    { fileToken: 'cad-1' },
  ]
  const loaded: string[] = []
  const productBuffers = await Promise.all(['#e66', '#6c6', '#66e'].map((background) => sharp({ create: { width: 20, height: 20, channels: 4, background } }).png().toBuffer()))
  const result = await combineProductionInventoryImages(
    [refs.slice(0, 3), [refs[3]!, { fileToken: 'logo-2' }], [refs[4]!, { fileToken: 'cad-2' }]],
    async (ref) => { loaded.push(ref.fileToken); return ref.fileToken.startsWith('product-') ? productBuffers[Number(ref.fileToken.at(-1)) - 1]! : productBuffers[0]! },
  )
  assert.deepEqual(loaded, ['product-1', 'product-2', 'product-3', 'logo-1', 'cad-1'])
  assert.ok(result?.buffer.length)
  const metadata = await sharp(result!.buffer).metadata()
  assert.deepEqual({ width: metadata.width, height: metadata.height }, { width: 1200, height: 720 })
  const { data, info } = await sharp(result!.buffer).raw().toBuffer({ resolveWithObject: true })
  const centerPixel = (x: number, y: number) => [...data.slice((y * info.width + x) * info.channels, (y * info.width + x + 1) * info.channels)].slice(0, 3)
  assert.deepEqual(centerPixel(200, 116), [238, 102, 102])
  assert.deepEqual(centerPixel(200, 348), [102, 204, 102])
  assert.deepEqual(centerPixel(200, 580), [102, 102, 238])
})
