import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'

const orderId = '11111111-2222-4333-8444-555555555555'
const assetId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const entryId = '22222222-2222-4333-8444-555555555555'
const html = Buffer.from('<!doctype html><script>window.opener.localStorage.setItem("attachment-executed","yes")</script>')

async function fixture(t: test.TestContext, buffer: Buffer, contentType: string, filename: string) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'production-attachment-response-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  await fs.writeFile(path.join(directory, 'original'), buffer)
  let allowed = true
  let reads = 0
  const attachment = { asset_id: assetId, name: filename }
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'attachment-fixture', user_id: 'fixture', name: '隔离验收' }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
    if (sql.includes('FROM production_orders po')) return { rows: allowed ? [{ id: orderId, payload: { dxfFiles: [attachment] } }] : [] }
    if (sql.includes('FROM audit_logs')) return { rows: [{ id: entryId, action: 'production_order.fields.save', before_value: { dxfFiles: [attachment] }, after_value: {} }] }
    if (sql.includes('FROM file_assets')) {
      reads++
      return { rows: [{ storage_path: 'original', content_type: contentType, original_name: filename }] }
    }
    throw new Error(`Unexpected attachment query: ${sql}`)
  } } as never
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory, AUTH_SESSION_COOKIE: 'attachment_session' })
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerProductionWorkspaceRoutes(app, config, pool)
  const urls = [
    `/api/production-workspace/${orderId}/images/${assetId}`,
    `/api/production-workspace/${orderId}/history/${entryId}/attachments/dxfFiles/before/0`,
  ]
  const request = (url: string, headers: Record<string, string> = {}) => app.inject({ url, headers: { cookie: 'attachment_session=fixture', ...headers } })
  return { app, urls, request, deny: () => { allowed = false }, reads: () => reads }
}

for (const [name, contentType, buffer] of [
  ['网页.html', 'text/html', html],
  ['伪装.png', 'image/png', html],
  ['伪装.mp4', 'video/mp4', html],
  ['镭射.dxf', 'application/dxf', html],
  ['矢量.svg', 'image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
  ['图纸.pdf', 'application/pdf', Buffer.from('%PDF-1.7\nfixture')],
] as const) {
  for (const source of [0, 1]) test(`${source ? 'historical' : 'current'} ${name} downloads as inert bytes even with preview requested`, async t => {
    const f = await fixture(t, buffer, contentType, name)
    for (const url of [f.urls[source]]) {
      for (const suffix of ['', '?preview=thumb']) {
        const response = await f.request(url + suffix)
        assert.equal(response.statusCode, 200, response.body)
        assert.equal(response.headers['content-type'], 'application/octet-stream')
        assert.match(String(response.headers['content-disposition']), /^attachment;/)
        assert.ok(String(response.headers['content-disposition']).includes(encodeURIComponent(name)))
        assert.equal(response.headers['x-content-type-options'], 'nosniff')
        assert.match(String(response.headers['content-security-policy']), /sandbox/)
        assert.match(String(response.headers['content-security-policy']), /default-src 'none'/)
        assert.deepEqual(response.rawPayload, buffer)
      }
    }
  })
}

test('actual raster bytes override an unsafe stored MIME while originals, previews and permission gates remain intact', async t => {
  const original = makePng(1200, 800)
  const f = await fixture(t, original, 'text/html', '产品原图.png')
  for (const url of f.urls) {
    const response = await f.request(url)
    assert.equal(response.headers['content-type'], 'image/png')
    assert.match(String(response.headers['content-disposition']), /^inline;/)
    assert.equal(response.headers['x-content-type-options'], 'nosniff')
    assert.deepEqual(response.rawPayload, original)
  }
  const preview = await f.request(f.urls[0] + '?preview=thumb')
  assert.equal(preview.headers['content-type'], 'image/webp')
  assert.ok(preview.rawPayload.length < original.length)
  const reads = f.reads()
  f.deny()
  for (const url of f.urls) assert.equal((await f.request(url)).statusCode, 404)
  assert.equal(f.reads(), reads, 'denied attachments never reach storage')
})

test('recognized movie contents retain inline playback without trusting a video MIME alone', async t => {
  const movie = Buffer.from('000000186674797071742020000000007174202000000000', 'hex')
  const f = await fixture(t, movie, 'application/octet-stream', '样品.mov')
  for (const url of f.urls) {
    const response = await f.request(url)
    assert.equal(response.headers['content-type'], 'video/quicktime')
    assert.match(String(response.headers['content-disposition']), /^inline;/)
    assert.equal(response.headers['x-content-type-options'], 'nosniff')
    assert.deepEqual(response.rawPayload, movie)
  }
})

test('MP4 compatibility brands permit inline playback when the major brand is newer', async t => {
  const movie = Buffer.alloc(24)
  movie.writeUInt32BE(movie.length, 0)
  movie.write('ftyp', 4, 'ascii')
  movie.write('iso6', 8, 'ascii')
  movie.writeUInt32BE(0, 12)
  movie.write('mp42', 16, 'ascii')
  movie.write('isom', 20, 'ascii')
  const f = await fixture(t, movie, 'application/octet-stream', '手机视频.mp4')
  const response = await f.request(f.urls[0])
  assert.equal(response.headers['content-type'], 'video/mp4')
  assert.match(String(response.headers['content-disposition']), /^inline;/)
})

for (const source of [0, 1]) {
  test(`${source ? 'historical' : 'current'} video supports tail reads and retains full original download`, async t => {
    const movie = Buffer.concat([Buffer.from('00000018667479706d7034320000000069736f6d6d703432', 'hex'), Buffer.alloc(100, 7)])
    const f = await fixture(t, movie, 'application/octet-stream', '产品影像.mp4')
    const response = await f.request(f.urls[source], { range: 'bytes=-24' })
    assert.equal(response.statusCode, 206)
    assert.equal(response.headers['content-type'], 'video/mp4')
    assert.equal(response.headers['content-range'], 'bytes 100-123/124')
    assert.deepEqual(response.rawPayload, movie.subarray(100))
    const download = await f.request(f.urls[source])
    assert.equal(download.statusCode, 200)
    assert.deepEqual(download.rawPayload, movie)
  })

  for (const range of ['bytes=-12', 'bytes=200-']) {
    test(`${source ? 'historical' : 'current'} video rechecks permission after storage read for ${range}`, async t => {
      const movie = Buffer.from('00000018667479706d7034320000000069736f6d6d703432', 'hex')
      const f = await fixture(t, movie, 'video/mp4', '产品影像.mp4')
      const readFile = fs.readFile.bind(fs)
      t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
        const result = await readFile(...args)
        f.deny()
        return result
      })
      const response = await f.request(f.urls[source], { range })
      assert.equal(response.statusCode, 404)
      assert.equal(response.headers['cache-control'], 'private, no-store')
      assert.equal(response.headers['content-range'], undefined)
      assert.equal(response.headers['accept-ranges'], undefined)
      assert.notDeepEqual(response.rawPayload, movie)
      const reads = f.reads()
      assert.equal((await f.request(f.urls[source], { range })).statusCode, 404)
      assert.equal(f.reads(), reads, 'subsequent denied segment never reaches storage')
    })
  }
}

test('a forged video with a range remains an inert full download', async t => {
  const f = await fixture(t, html, 'video/mp4', '伪装.mp4')
  const response = await f.request(f.urls[0], { range: 'bytes=0-8' })
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['content-type'], 'application/octet-stream')
  assert.equal(response.headers['accept-ranges'], undefined)
  assert.equal(response.headers['content-range'], undefined)
  assert.match(String(response.headers['content-disposition']), /^attachment;/)
  assert.deepEqual(response.rawPayload, html)
})
