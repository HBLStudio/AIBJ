import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { productionAttachmentResponseGuard } from './production-attachment-access.js'
import { sendProductionAttachment } from './production-attachment-response.js'

// The playback index of phone recordings can be at the end of a large MP4.
const movie = Buffer.concat([Buffer.from('00000018667479706d7034320000000069736f6d6d703432', 'hex'), Buffer.alloc(100, 7)])

async function fixture(t: test.TestContext) {
  const app = Fastify()
  t.after(() => app.close())
  const config = loadConfig({ NODE_ENV: 'test' })
  const guard = productionAttachmentResponseGuard()
  let allowed = true
  let checks = 0
  app.get('/movie', { onSend: guard.onSend }, (request, reply) => {
    guard.remember(request, async () => { checks++; return allowed ? null : { status: 403, error: 'production_workspace_forbidden' } })
    return sendProductionAttachment(request, reply, config, { buffer: movie, contentType: 'video/mp4' }, 'private, max-age=300', '产品影像.mp4')
  })
  return { app, deny: () => { allowed = false }, checks: () => checks }
}

for (const [range, start, end] of [
  ['bytes=0-15', 0, 15], ['bytes=100-', 100, 123], ['bytes=-24', 100, 123],
  ['bytes=100-99999', 100, 123], ['bytes=-99999', 0, 123], ['bytes=0-0', 0, 0],
] as const) {
  test(`recognized video serves exactly the requested segment ${range}`, async t => {
    const f = await fixture(t)
    const response = await f.app.inject({ url: '/movie', headers: { range } })
    assert.equal(response.statusCode, 206)
    assert.equal(response.headers['accept-ranges'], 'bytes')
    assert.equal(response.headers['content-range'], `bytes ${start}-${end}/${movie.length}`)
    assert.equal(Number(response.headers['content-length']), end - start + 1)
    assert.equal(response.headers['content-type'], 'video/mp4')
    assert.equal(response.headers['x-content-type-options'], 'nosniff')
    assert.match(String(response.headers['content-disposition']), /^inline;/)
    assert.equal(response.headers['cache-control'], 'private, max-age=300')
    assert.deepEqual(response.rawPayload, movie.subarray(start, end + 1))
    assert.equal(f.checks(), 1, 'partial responses must pass the final permission recheck')
  })
}

for (const range of ['bytes=124-', 'bytes=200-300', 'bytes=10-9', 'bytes=-0', 'bytes=184467440737095516150-']) {
  test(`unsatisfiable video range returns an empty 416: ${range}`, async t => {
    const f = await fixture(t)
    const response = await f.app.inject({ url: '/movie', headers: { range } })
    assert.equal(response.statusCode, 416)
    assert.equal(response.headers['content-range'], `bytes */${movie.length}`)
    assert.equal(response.headers['accept-ranges'], 'bytes')
    assert.equal(response.rawPayload.length, 0)
    assert.equal(f.checks(), 1)
  })
}

for (const range of [undefined, 'bytes=0-1,10-11', 'items=0-1', 'bytes=abc-', 'bytes=-']) {
  test(`full download remains available for absent or unsupported ranges: ${range}`, async t => {
    const f = await fixture(t)
    const response = await f.app.inject({ url: '/movie', headers: range ? { range } : {} })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['accept-ranges'], 'bytes')
    assert.equal(response.headers['content-range'], undefined)
    assert.deepEqual(response.rawPayload, movie)
  })
}

test('unverified and empty If-Range validators fall back to the complete original', async t => {
  const f = await fixture(t)
  for (const validator of ['', '"old-version"', 'Mon, 23 Nov 2026 00:00:00 GMT']) {
    const response = await f.app.inject({ url: '/movie', headers: { range: 'bytes=1-5', 'if-range': validator } })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.rawPayload, movie)
  }
})

test('HEAD describes the original without transferring a video body', async t => {
  const f = await fixture(t)
  const response = await f.app.inject({ method: 'HEAD', url: '/movie', headers: { range: 'bytes=1-5' } })
  assert.equal(response.statusCode, 200)
  assert.equal(Number(response.headers['content-length']), movie.length)
  assert.equal(response.rawPayload.length, 0)
})

for (const range of ['bytes=0-15', 'bytes=124-']) {
  test(`revoked access suppresses video bytes and size information for ${range}`, async t => {
    const f = await fixture(t)
    f.deny()
    const response = await f.app.inject({ url: '/movie', headers: { range } })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error, 'production_workspace_forbidden')
    for (const header of ['content-range', 'accept-ranges', 'content-disposition']) assert.equal(response.headers[header], undefined)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert.equal(f.checks(), 1)
  })
}
