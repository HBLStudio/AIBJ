import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { loadConfig } from '../../shared/config.js'
import {
  prepareMessageImageForFeishu,
  uploadMessageImage,
  uploadMessageImageBestEffort,
} from './feishu-notification-delivery.js'

const config = loadConfig({
  NODE_ENV: 'test',
  AUTH_SESSION_COOKIE: 'test_session',
  FEISHU_APP_ID: 'synthetic-app',
  FEISHU_APP_SECRET: 'synthetic-secret',
})

async function makeLargePng(width: number, height: number) {
  // Raw noise RGB buffer produces a large valid PNG that compresses cleanly to JPEG
  const raw = Buffer.alloc(width * height * 3)
  for (let i = 0; i < raw.length; i += 3) {
    raw[i] = (i * 37) & 0xff
    raw[i + 1] = (i * 73) & 0xff
    raw[i + 2] = (i * 19) & 0xff
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer()
}

test('prepareMessageImageForFeishu passes through small native images untouched and compresses oversized ones', async () => {
  const tiny = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#336699' } }).png().toBuffer()
  const untouched = await prepareMessageImageForFeishu({ filename: 'small.png', contentType: 'image/png', buffer: tiny })
  assert.equal(untouched.buffer, tiny)
  assert.equal(untouched.contentType, 'image/png')

  const bigPng = await makeLargePng(1400, 1400)
  assert.ok(bigPng.byteLength > 200_000)
  const compressed = await prepareMessageImageForFeishu(
    { filename: 'huge.png', contentType: 'image/png', buffer: bigPng },
    { maxBytes: 180_000 },
  )
  assert.equal(compressed.contentType, 'image/jpeg')
  assert.equal(compressed.filename, 'huge.jpg')
  assert.ok(compressed.buffer.byteLength <= 180_000)
})

test('uploadMessageImage retries with forced compression when Feishu rejects file size exceed', async (t) => {
  const original = globalThis.fetch
  const sample = await makeLargePng(600, 600)
  const uploadedSizes: number[] = []
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.includes('tenant_access_token')) {
      return Response.json({ code: 0, tenant_access_token: 'tok', expire: 7200 })
    }
    if (url.pathname.endsWith('/im/v1/images')) {
      const form = init?.body as FormData
      const blob = form.get('image') as Blob
      const buf = Buffer.from(await blob.arrayBuffer())
      uploadedSizes.push(buf.byteLength)
      if (uploadedSizes.length === 1) {
        return Response.json({ code: 234007, msg: 'The file size exceed the max value.' }, { status: 400 })
      }
      return Response.json({ code: 0, data: { image_key: 'img_compressed_ok' } })
    }
    throw new Error(`unexpected ${url.pathname}`)
  }
  t.after(() => { globalThis.fetch = original })

  const key = await uploadMessageImage(config, { filename: 'photo.png', contentType: 'image/png', buffer: sample })
  assert.equal(key, 'img_compressed_ok')
  assert.equal(uploadedSizes.length, 2)
  assert.ok(uploadedSizes[1]! < uploadedSizes[0]!)
})

test('uploadMessageImageBestEffort degrades on persistent size/format error but rethrows transient 5xx', async (t) => {
  const original = globalThis.fetch
  let mode: 'size_error' | 'server_502' = 'size_error'
  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    if (url.pathname.includes('tenant_access_token')) {
      return Response.json({ code: 0, tenant_access_token: 'tok', expire: 7200 })
    }
    if (url.pathname.endsWith('/im/v1/images')) {
      if (mode === 'size_error') {
        return Response.json({ code: 234007, msg: 'The file size exceed the max value.' }, { status: 400 })
      }
      return Response.json({ code: 500, msg: 'upstream_timeout' }, { status: 502 })
    }
    throw new Error(`unexpected ${url.pathname}`)
  }
  t.after(() => { globalThis.fetch = original })

  const sample = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#224466' } }).png().toBuffer()
  const degraded = await uploadMessageImageBestEffort(config, { filename: 'bad.png', contentType: 'image/png', buffer: sample })
  assert.deepEqual(degraded, { imageKey: null, degraded: true })

  mode = 'server_502'
  await assert.rejects(() => uploadMessageImageBestEffort(config, { filename: 'ok.png', contentType: 'image/png', buffer: sample }))
})
