import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
import { convertWebpToPng, toExcelEmbeddableImage } from './excel-export-image.js'

const { PNG } = createRequire(import.meta.url)('pngjs') as {
  PNG: { sync: { read: (buffer: Buffer) => { width: number; height: number } } }
}

const onePixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9aQAAAABJRU5ErkJggg==', 'base64')
const onePixelWebp = Buffer.from('UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA', 'base64')

test('converts webp bytes to a png buffer', async () => {
  const png = await convertWebpToPng(onePixelWebp)
  assert.equal(png[0], 0x89)
  assert.equal(png[1], 0x50)
  const parsed = PNG.sync.read(png)
  assert.equal(parsed.width, 1)
  assert.equal(parsed.height, 1)
})

test('toExcelEmbeddableImage keeps jpeg/png/gif and converts webp', async () => {
  assert.deepEqual(await toExcelEmbeddableImage(onePixelPng, 'png'), { buffer: onePixelPng, extension: 'png' })
  const converted = await toExcelEmbeddableImage(onePixelWebp, 'webp')
  assert.equal(converted?.extension, 'png')
  assert.equal(converted?.buffer[0], 0x89)
  assert.equal(await toExcelEmbeddableImage(Buffer.from('RIFF....WEBP'), 'webp'), null)
  assert.equal(await toExcelEmbeddableImage(Buffer.alloc(0), 'png'), null)
  assert.equal(await toExcelEmbeddableImage(onePixelPng, null), null)
})

test('convertWebpToPng rejects garbage that only looks like webp', async () => {
  await assert.rejects(convertWebpToPng(Buffer.from('RIFF....WEBP')), /webp_to_png_failed/)
  await assert.rejects(convertWebpToPng(Buffer.alloc(0)), /webp_to_png_failed/)
})
