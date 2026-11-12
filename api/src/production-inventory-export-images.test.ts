import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { prepareProductionInventoryImages } from './production-inventory-export-images.js'

test('inventory export prepares every image independently and preserves attachment order and content', async () => {
  const colors = ['#e66', '#6c6', '#66e']
  const buffers = await Promise.all(colors.map((background) => sharp({ create: { width: 20, height: 20, channels: 4, background } }).png().toBuffer()))
  const result = await prepareProductionInventoryImages(
    [{ fileToken: 'first' }, { fileToken: 'second' }, { fileToken: 'third' }],
    async (ref) => buffers[['first', 'second', 'third'].indexOf(ref.fileToken)]!,
  )
  assert.equal(result.images.length, 3)
  assert.equal(result.text, '')
  const pixels = await Promise.all(result.images.map(async (image) => {
    assert.equal(image.width, 20)
    assert.equal(image.height, 20)
    const metadata = await sharp(image.buffer).metadata()
    assert.equal(metadata.format, 'png')
    const { data } = await sharp(image.buffer).raw().toBuffer({ resolveWithObject: true })
    return [...data.slice(0, 3)]
  }))
  assert.deepEqual(pixels, [[238, 102, 102], [102, 204, 102], [102, 102, 238]])
})

test('inventory image preparation reports missing, corrupt and failed attachments without losing later images', async () => {
  const good = await sharp({ create: { width: 1000, height: 500, channels: 4, background: '#e66' } }).jpeg().toBuffer()
  const failures: string[] = []
  const result = await prepareProductionInventoryImages(
    ['missing', 'corrupt', 'offline', 'good', 'empty'].map((fileToken) => ({ fileToken, name: `${fileToken}.png` })),
    async (ref) => {
      if (ref.fileToken === 'missing') return null
      if (ref.fileToken === 'empty') return Buffer.alloc(0)
      if (ref.fileToken === 'offline') throw new Error('offline')
      return ref.fileToken === 'good' ? good : Buffer.from('corrupt')
    },
    (name) => { failures.push(name) },
  )
  assert.equal(result.images.length, 1)
  assert.deepEqual({ width: result.images[0]!.width, height: result.images[0]!.height }, { width: 1000, height: 500 })
  assert.deepEqual(failures, ['missing.png', 'corrupt.png', 'offline.png', 'empty.png'])
  for (const name of failures) assert.ok(result.text.includes(`${name}（图片未导出`))
})

test('empty inventory image groups remain blank and unnamed failures use a readable fallback', async () => {
  assert.deepEqual(await prepareProductionInventoryImages([], async () => { throw new Error('must not load') }), { images: [], text: '' })
  const result = await prepareProductionInventoryImages([{ fileToken: 'missing' }], async () => null)
  assert.match(result.text, /^图片1（图片未导出/)
  assert.doesNotMatch(result.text, /missing/)
})

test('inventory export preserves full decoded pixels and orientation for PNG, JPEG and WebP', async () => {
  const pattern = Buffer.from(`<svg width="605" height="582"><rect width="605" height="582" fill="white"/><path d="M1 1L604 581M604 1L1 581" stroke="black"/><text x="100" y="200" font-size="16">GSE2377-14K 4.3mm</text></svg>`)
  for (const format of ['png', 'jpeg', 'webp'] as const) {
    const source = await sharp(pattern)[format]().toBuffer()
    const result = await prepareProductionInventoryImages([{ fileToken: format }], async () => source)
    const embedded = result.images[0]!
    assert.equal(embedded.width, 605, format)
    assert.equal(embedded.height, 582, format)
    assert.equal((await sharp(embedded.buffer).metadata()).format, 'png')
    assert.deepEqual(await sharp(embedded.buffer).ensureAlpha().raw().toBuffer(),
      await sharp(source).rotate().ensureAlpha().raw().toBuffer(), format)
  }
  const rotated = await sharp(pattern).jpeg().withMetadata({ orientation: 6 }).toBuffer()
  const result = await prepareProductionInventoryImages([{ fileToken: 'rotated' }], async () => rotated)
  assert.equal(result.images[0]!.width, 582)
  assert.equal(result.images[0]!.height, 605)
  assert.deepEqual(await sharp(result.images[0]!.buffer).raw().toBuffer(), await sharp(rotated).rotate().raw().toBuffer())
})
