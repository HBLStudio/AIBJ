import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { productionCustomExportIsImage, prepareProductionCustomExportImage, loadProductionCustomExportAttachment } from './production-custom-export-images.js'
import { loadConfig } from '../../shared/config.js'
import type { Pool } from 'pg'

test('image metadata distinguishes pictures, mixed files, and unknown original names', () => {
  assert.equal(productionCustomExportIsImage({ name: 'image.PNG' }), true)
  assert.equal(productionCustomExportIsImage({ name: '产品图', contentType: 'image/webp' }), true)
  assert.equal(productionCustomExportIsImage({ name: 'file.bin', contentType: 'image/png' }), true)
  assert.equal(productionCustomExportIsImage({ name: 'logo.ai' }), false)
  assert.equal(productionCustomExportIsImage({ name: 'mold.mp4' }), false)
  assert.equal(productionCustomExportIsImage({ name: '图纸', contentType: 'application/pdf' }), false)
  assert.equal(productionCustomExportIsImage({ name: '产品图', contentType: 'application/octet-stream' }), undefined)
})

test('large WebP pictures become bounded PNG previews with the original aspect ratio', async () => {
  const input = await sharp({ create: { width: 1600, height: 800, channels: 4, background: '#358675' } }).webp().toBuffer()
  const result = await prepareProductionCustomExportImage(input)
  const metadata = await sharp(result.buffer).metadata()
  assert.equal(metadata.format, 'png')
  assert.equal(result.width, 480)
  assert.equal(result.height, 240)
  await assert.rejects(prepareProductionCustomExportImage(Buffer.from('broken')))
  await assert.rejects(prepareProductionCustomExportImage(Buffer.alloc(20 * 1024 * 1024 + 1)), /image_size_invalid/)
})

test('missing local attachments return null without a Feishu fallback', async () => {
  const pool = { query: async () => ({ rows: [] }) } as unknown as Pool
  const result = await loadProductionCustomExportAttachment(pool, loadConfig({ NODE_ENV: 'test' }), {
    fileToken: '33333333-3333-4333-8333-333333333333', name: 'missing.png',
  })
  assert.equal(result, null)
})
