import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import sharp from 'sharp'
import { crc32, deflateSync } from 'node:zlib'
import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { FeishuMediaCache, feishuMediaCache, resetFeishuMediaCachesForTests } from './feishu-media-cache.js'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES } from '../../shared/upload-limits.js'

const moduleUrl = new URL('./authorized-image-response.js', import.meta.url).href
const imageApi = async () => {
  const loaded = await import(moduleUrl).catch(() => null)
  assert.equal(typeof loaded?.sendAuthorizedImage, 'function', 'authorized image preview response is implemented')
  return loaded as typeof import('./authorized-image-response.js')
}

function bitmap() {
  const bytes = Buffer.alloc(54 + 8)
  bytes.write('BM')
  bytes.writeUInt32LE(bytes.length, 2)
  bytes.writeUInt32LE(54, 10)
  bytes.writeUInt32LE(40, 14)
  bytes.writeInt32LE(2, 18)
  bytes.writeInt32LE(1, 22)
  bytes.writeUInt16LE(1, 26)
  bytes.writeUInt16LE(24, 28)
  bytes.writeUInt32LE(8, 34)
  bytes.set([0, 0, 255, 0, 255, 0, 0, 0], 54)
  return bytes
}

function animatedPng() {
  const chunk = (name: string, bytes: Buffer) => {
    const data = Buffer.concat([Buffer.from(name), bytes])
    const size = Buffer.alloc(4), check = Buffer.alloc(4)
    size.writeUInt32BE(bytes.length)
    check.writeUInt32BE(crc32(data) >>> 0)
    return Buffer.concat([size, data, check])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(2, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6
  const control = Buffer.alloc(8)
  control.writeUInt32BE(2)
  const frame = (sequence: number) => {
    const bytes = Buffer.alloc(26)
    bytes.writeUInt32BE(sequence, 0); bytes.writeUInt32BE(2, 4); bytes.writeUInt32BE(1, 8)
    bytes.writeUInt16BE(1, 20); bytes.writeUInt16BE(10, 22)
    return chunk('fcTL', bytes)
  }
  const sequence = Buffer.alloc(4)
  sequence.writeUInt32BE(2)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('acTL', control),
    frame(0), chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0, 255, 255, 0, 0, 255]))),
    frame(1), chunk('fdAT', Buffer.concat([sequence, deflateSync(Buffer.from([0, 0, 0, 255, 255, 0, 0, 255, 255]))])),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

test('animated PNG keeps its original frames for both preview sizes and conditional cache reuse', async (t) => {
  const { prepareImagePreview, sendAuthorizedImage } = await imageApi()
  const source = { buffer: animatedPng(), contentType: 'image/png' }
  assert.equal((await sharp(source.buffer).metadata()).format, 'png')
  for (const size of ['thumb', 'detail'] as const) {
    assert.ok(await prepareImagePreview(source, size) === source, 'animated PNG must not become a static preview')
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-apng-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const app = Fastify()
  t.after(() => app.close())
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  app.get('/image', (request, reply) => sendAuthorizedImage(request, reply, config, source, 'private, max-age=300'))
  for (const size of ['thumb', 'detail']) {
    const first = await app.inject(`/image?preview=${size}`)
    assert.deepEqual(first.rawPayload, source.buffer)
    const cached = await app.inject(`/image?preview=${size}`)
    assert.deepEqual(cached.rawPayload, source.buffer)
    assert.equal((await app.inject({ url: `/image?preview=${size}`, headers: { 'if-none-match': String(first.headers.etag) } })).statusCode, 304)
  }
})

test('large paletted BMP bypasses synchronous pixel decoding', async () => {
  const { prepareImagePreview } = await imageApi()
  const bytes = Buffer.alloc(62 + 1000 * 5000)
  bytes.write('BM'); bytes.writeUInt32LE(bytes.length, 2); bytes.writeUInt32LE(62, 10)
  bytes.writeUInt32LE(40, 14); bytes.writeInt32LE(8000, 18); bytes.writeInt32LE(5000, 22)
  bytes.writeUInt16LE(1, 26); bytes.writeUInt16LE(1, 28); bytes.writeUInt32LE(1000 * 5000, 34)
  bytes.set([255, 255, 255, 0], 58)
  const source = { buffer: bytes, contentType: 'image/bmp' }
  assert.ok(await prepareImagePreview(source, 'thumb') === source, 'large BMP must preserve its original instead of blocking the main thread')
})

test('preview parameters are strictly bounded and do not change original downloads', async () => {
  const { parseImagePreview } = await imageApi()
  assert.equal(parseImagePreview({ preview: 'thumb' }), 'thumb')
  assert.equal(parseImagePreview({ preview: 'detail' }), 'detail')
  for (const query of [null, {}, { preview: 'original' }, { preview: ['thumb'] }, { preview: '4096' }]) assert.equal(parseImagePreview(query), null)
})

test('PNG JPEG WebP and historical BMP previews retain aspect without changing original bytes', async () => {
  const { prepareImagePreview } = await imageApi()
  const png = makePng(1200, 800)
  for (const media of [
    { buffer: png, contentType: 'image/png' },
    { buffer: await sharp(png).jpeg().toBuffer(), contentType: 'image/jpeg' },
    { buffer: await sharp(png).webp().toBuffer(), contentType: 'image/webp' },
    { buffer: bitmap(), contentType: 'image/bmp' },
  ]) {
    const before = Buffer.from(media.buffer)
    const preview = await prepareImagePreview(media, 'thumb')
    const meta = await sharp(preview.buffer).metadata()
    assert.ok(meta.width! <= 256 && meta.height! <= 256)
    assert.deepEqual(media.buffer, before)
    assert.ok(preview.buffer.length > 0)
    if (media.contentType !== 'image/bmp') assert.equal(meta.width, 256)
  }
})

test('detail previews retain transparency and image orientation', async () => {
  const { prepareImagePreview } = await imageApi()
  const transparent = await sharp({ create: { width: 1600, height: 800, channels: 4, background: { r: 255, g: 0, b: 0, alpha: .4 } } }).png().toBuffer()
  const thumb = await prepareImagePreview({ buffer: transparent, contentType: 'image/png' }, 'detail')
  const metadata = await sharp(thumb.buffer).metadata()
  assert.equal(metadata.width, 1280)
  assert.equal(metadata.height, 640)
  assert.equal(metadata.hasAlpha, true)
  const rotated = await sharp(makePng(1600, 800)).jpeg().withMetadata({ orientation: 6 }).toBuffer()
  const rotatedPreview = await prepareImagePreview({ buffer: rotated, contentType: 'image/jpeg' }, 'thumb')
  const rotatedMeta = await sharp(rotatedPreview.buffer).metadata()
  assert.equal(rotatedMeta.height, 256)
  assert.equal(rotatedMeta.width, 128)
})

test('invalid SVG and animated sources fall back to the original instead of breaking existing images', async () => {
  const { prepareImagePreview } = await imageApi()
  const animated = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  for (const media of [
    { buffer: Buffer.from('invalid image'), contentType: 'image/png' },
    { buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), contentType: 'image/svg+xml' },
    { buffer: animated, contentType: 'image/gif' },
  ]) assert.equal(await prepareImagePreview(media, 'thumb'), media)
})

test('multi-frame WebP and oversized sources preserve the original', async () => {
  const { prepareImagePreview } = await imageApi()
  const frames = Buffer.concat([Buffer.alloc(16, 30), Buffer.alloc(16, 220)])
  const animated = await sharp(frames, { raw: { width: 2, height: 4, channels: 4, pageHeight: 2 } })
    .webp({ loop: 0, delay: [100, 100] }).toBuffer()
  assert.equal((await sharp(animated, { animated: true }).metadata()).pages, 2)
  const media = { buffer: animated, contentType: 'image/webp' }
  assert.equal(await prepareImagePreview(media, 'thumb'), media)
  const oversized = { buffer: Buffer.alloc(MAX_FEISHU_MEDIA_DOWNLOAD_BYTES + 1), contentType: 'image/png' }
  assert.equal(await prepareImagePreview(oversized, 'thumb'), oversized)
})

test('concurrent previews share conversion and a fresh cache instance reuses disk bytes', async (t) => {
  const { sendAuthorizedImage } = await imageApi()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-preview-reuse-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  const source = { buffer: makePng(1800, 1200), contentType: 'image/png' }
  const samples: Array<{ cache: { misses: number; joined: number; diskHits: number }; shared: boolean }> = []
  const app = Fastify()
  t.after(() => app.close())
  app.get('/image', (request, reply) => {
    request.log.debug = ((sample: unknown) => samples.push(sample as typeof samples[number])) as never
    return sendAuthorizedImage(request, reply, config, source, 'private, max-age=300')
  })
  const responses = await Promise.all(Array.from({ length: 8 }, () => app.inject('/image?preview=thumb')))
  assert.ok(responses.every(response => response.statusCode === 200 && response.rawPayload.equals(responses[0].rawPayload)))
  assert.equal(samples.at(-1)!.cache.misses, 1)
  assert.ok(samples.some(sample => sample.shared || sample.cache.joined > 0), 'concurrent requests share conversion before or within the cache')
  resetFeishuMediaCachesForTests()
  const reused = await app.inject('/image?preview=thumb')
  assert.deepEqual(reused.rawPayload, responses[0].rawPayload)
  assert.equal(samples.at(-1)!.cache.diskHits, 1)
  assert.equal(samples.at(-1)!.cache.misses, 0)
})

test('an unwritable preview cache does not fail an authorized image response', async (t) => {
  const { sendAuthorizedImage } = await imageApi()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-preview-write-fail-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  await fs.writeFile(path.join(directory, 'image-preview-cache-v1'), 'not a directory')
  const app = Fastify()
  t.after(() => app.close())
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  app.get('/image', (request, reply) => sendAuthorizedImage(request, reply, config, {
    buffer: makePng(100, 50), contentType: 'image/png',
  }, 'private, max-age=300'))
  const result = await app.inject('/image?preview=thumb')
  assert.equal(result.statusCode, 200)
  assert.equal((await sharp(result.rawPayload).metadata()).width, 100)
})

test('a disconnected response skips conversion storage and releases abort listeners', async (t) => {
  const { sendAuthorizedImage } = await imageApi()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-preview-disconnect-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const requestRaw = new EventEmitter()
  const responseRaw = new EventEmitter()
  let sent = false
  const reply = {
    raw: responseRaw, header: () => reply, type: () => reply, code: () => reply,
    send: (payload?: Buffer) => { sent = payload !== undefined; return reply },
  }
  const pending = sendAuthorizedImage({
    query: { preview: 'thumb' }, headers: {}, raw: requestRaw, log: { debug() {}, info() {} },
  } as never, reply as never, loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory }), {
    buffer: makePng(1600, 800), contentType: 'image/png',
  }, 'private, max-age=300')
  requestRaw.emit('aborted')
  assert.equal(await pending, reply)
  assert.equal(sent, false)
  assert.equal(requestRaw.listenerCount('aborted'), 0)
  assert.equal(responseRaw.listenerCount('close'), 0)
  assert.deepEqual(await fs.readdir(path.join(directory, 'image-preview-cache-v1')).catch(() => []), [])
})

test('private preview revalidation still checks authorization and original response remains byte exact', async (t) => {
  const { sendAuthorizedImage } = await imageApi()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-authorized-preview-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  let authorized = true
  let source = { buffer: makePng(1200, 800), contentType: 'image/png' }
  const app = Fastify()
  t.after(() => app.close())
  app.get('/image', async (request, reply) => {
    if (!authorized) return reply.code(403).send()
    return sendAuthorizedImage(request, reply, config, source, 'private, max-age=300')
  })
  const original = await app.inject('/image')
  assert.equal(original.headers['cache-control'], 'private, max-age=300')
  assert.deepEqual(original.rawPayload, source.buffer)
  const first = await app.inject('/image?preview=thumb')
  assert.equal(first.statusCode, 200)
  assert.equal(first.headers['cache-control'], 'private, no-cache')
  assert.equal(first.headers['content-type'], 'image/webp')
  assert.match(String(first.headers['server-timing']), /image_preview;dur=/)
  const tag = String(first.headers.etag)
  const revalidated = await app.inject({ url: '/image?preview=thumb', headers: { 'if-none-match': tag } })
  assert.equal(revalidated.statusCode, 304)
  assert.equal(revalidated.rawPayload.length, 0)
  source = { buffer: makePng(800, 1200, [20, 200, 150]), contentType: 'image/png' }
  const changed = await app.inject({ url: '/image?preview=thumb', headers: { 'if-none-match': tag } })
  assert.equal(changed.statusCode, 200)
  assert.notEqual(changed.headers.etag, tag)
  authorized = false
  assert.equal((await app.inject({ url: '/image?preview=thumb', headers: { 'if-none-match': tag } })).statusCode, 403)
})

function deferred() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

function previewResponse(send: Awaited<ReturnType<typeof imageApi>>['sendAuthorizedImage'], config: ReturnType<typeof loadConfig>, buffer: Buffer) {
  const requestRaw = new EventEmitter()
  const responseRaw = new EventEmitter()
  const output = { sent: false, contentType: '' }
  const reply = {
    raw: responseRaw, header: () => reply, code: () => reply,
    type: (value: string) => { output.contentType = value; return reply },
    send: (payload?: Buffer) => { output.sent = payload !== undefined; return reply },
  }
  const pending = send({
    query: { preview: 'thumb' }, headers: {}, raw: requestRaw, log: { debug() {}, info() {} },
  } as never, reply as never, config, { buffer, contentType: 'image/png' }, 'private')
  return { pending, requestRaw, responseRaw, output }
}

test('disconnecting the first shared preview leaves an online joined response converting normally', async (t) => {
  const { sendAuthorizedImage } = await imageApi()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-preview-leader-abort-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  const blocked = deferred(), entered = deferred()
  // Keep the actual cache.load/inflight and response helper; only stall disk IO.
  t.mock.method(FeishuMediaCache.prototype as unknown as { readDisk: () => Promise<null> }, 'readDisk', async () => {
    entered.release()
    await blocked.promise
    return null
  })
  const source = makePng(32, 32)
  const first = previewResponse(sendAuthorizedImage, config, source)
  await entered.promise
  const joined = previewResponse(sendAuthorizedImage, config, Buffer.from(source))
  await new Promise<void>(resolve => setImmediate(resolve))
  try {
    first.requestRaw.emit('aborted')
    blocked.release()
    await Promise.all([first.pending, joined.pending])
    assert.equal(first.output.sent, false)
    assert.equal(joined.output.sent, true)
    assert.equal(joined.output.contentType, 'image/webp', 'the leader must not cancel an online joined response')
    assert.equal(first.requestRaw.listenerCount('aborted'), 0)
    assert.equal(joined.responseRaw.listenerCount('close'), 0)
  } finally {
    blocked.release()
    await Promise.allSettled([first.pending, joined.pending])
  }
})

test('a disconnected joined response finishes independently and returns its admission slot before shared work ends', async (t) => {
  const { sendAuthorizedImage } = await imageApi()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-preview-joiner-abort-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  const blocked = deferred(), entered = deferred()
  let diskReads = 0
  t.mock.method(FeishuMediaCache.prototype as unknown as { readDisk: () => Promise<null> }, 'readDisk', async () => {
    diskReads++
    entered.release()
    await blocked.promise
    return null
  })
  const source = makePng(32, 32)
  const responses = [previewResponse(sendAuthorizedImage, config, source)]
  await entered.promise
  responses.push(...Array.from({ length: 33 }, () => previewResponse(sendAuthorizedImage, config, Buffer.from(source))))
  let canceledFinished = false
  void responses[1].pending.then(() => { canceledFinished = true })
  await new Promise<void>(resolve => setImmediate(resolve))
  try {
    responses[1].responseRaw.emit('close')
    await new Promise<void>(resolve => setImmediate(resolve))
    const extra = previewResponse(sendAuthorizedImage, config, makePng(32, 32, [20, 40, 60]))
    responses.push(extra)
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.deepEqual({ canceledFinished, diskReads, extraSent: extra.output.sent }, {
      canceledFinished: true, diskReads: 2, extraSent: false,
    }, 'the canceled joiner must finish and release one of the 34 admissions while both tasks are blocked')
    assert.equal(responses[1].output.sent, false)
    assert.equal(responses[1].requestRaw.listenerCount('aborted'), 0)
    assert.equal(responses[1].responseRaw.listenerCount('close'), 0)
    blocked.release()
    await Promise.all(responses.map(response => response.pending))
    assert.equal(extra.output.contentType, 'image/webp')
  } finally {
    blocked.release()
    await Promise.allSettled(responses.map(response => response.pending))
  }
})

test('an over-budget preview skips the source key hash while preserving the original response ETag', async (t) => {
  const { sendAuthorizedImage } = await imageApi()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-preview-admission-hash-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  const blocked = deferred(), entered = deferred()
  t.mock.method(FeishuMediaCache.prototype as unknown as { readDisk: () => Promise<null> }, 'readDisk', async () => {
    entered.release()
    await blocked.promise
    return null
  })
  const source = makePng(32, 32)
  const responses = [previewResponse(sendAuthorizedImage, config, source)]
  await entered.promise
  responses.push(...Array.from({ length: 33 }, () => previewResponse(sendAuthorizedImage, config, Buffer.from(source))))
  const overflowSource = makePng(32, 32, [20, 40, 60])
  const hashPrototype = Object.getPrototypeOf(createHash('sha256')) as ReturnType<typeof createHash>
  const update = hashPrototype.update
  let sourceHashes = 0
  t.mock.method(hashPrototype, 'update', function (this: ReturnType<typeof createHash>, ...args: Parameters<typeof update>) {
    if (args[0] === overflowSource) sourceHashes++
    return update.apply(this, args)
  })
  try {
    const overflow = previewResponse(sendAuthorizedImage, config, overflowSource)
    responses.push(overflow)
    await overflow.pending
    assert.equal(overflow.output.sent, true)
    assert.equal(overflow.output.contentType, 'image/png')
    assert.equal(sourceHashes, 1, 'only the original response ETag may hash an over-budget source')
  } finally {
    blocked.release()
    await Promise.allSettled(responses.map(response => response.pending))
  }
})

test('all shared responses can leave an active conversion and its eventual bytes never enter preview storage', async (t) => {
  const { sendAuthorizedImage } = await imageApi()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-preview-all-abort-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  const source = makePng(32, 32)
  const converted = await sharp(source).webp().toBuffer()
  const blocked = deferred(), entered = deferred()
  let writes = 0
  t.mock.method(FeishuMediaCache.prototype as unknown as { readDisk: () => Promise<null> }, 'readDisk', async () => null)
  t.mock.method(FeishuMediaCache.prototype as unknown as { writeDisk: () => Promise<boolean> }, 'writeDisk', async () => {
    writes++
    return true
  })
  // Keep real prepareImagePreview and its CPU accounting, but control the
  // native completion so cancellation happens after conversion has started.
  t.mock.method(sharp.prototype as unknown as { toBuffer: () => Promise<Buffer> }, 'toBuffer', async () => {
    entered.release()
    await blocked.promise
    return converted
  })
  const first = previewResponse(sendAuthorizedImage, config, source)
  await entered.promise
  const joined = previewResponse(sendAuthorizedImage, config, Buffer.from(source))
  let finished = 0
  void first.pending.then(() => { finished++ })
  void joined.pending.then(() => { finished++ })
  await new Promise<void>(resolve => setImmediate(resolve))
  try {
    first.requestRaw.emit('aborted')
    joined.responseRaw.emit('close')
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(finished, 2, 'response lifetime must not wait for native conversion completion')
    assert.equal(first.output.sent, false)
    assert.equal(joined.output.sent, false)
    blocked.release()
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(writes, 0)
    assert.equal(feishuMediaCache(path.join(directory, 'image-preview-cache-v1')).statsSnapshot().memoryEntries, 0)
    assert.deepEqual(await fs.readdir(directory), [])
  } finally {
    blocked.release()
    await Promise.allSettled([first.pending, joined.pending])
  }
})
