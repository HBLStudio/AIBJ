import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { LegacyRecordError, readLegacyImage, readLegacyRecord } from './legacy-record-client.js'
import { legacyReadDetailUrl } from './legacy-record-links.js'

const secret = 'synthetic-bridge-secret-12345678901234567890'
const config = loadConfig({ NODE_ENV: 'test', LEGACY_RECORD_BRIDGE_SECRET: secret, LEGACY_QUOTE_PUBLIC_BASE_URL: 'https://old.invalid' })
const actor = { unionId: 'union-test', name: '测试', role: 'quoter' }

test('legacy links switch both types only after explicit bridge configuration', () => {
  for (const kind of ['quote', 'labor'] as const) {
    assert.equal(legacyReadDetailUrl(kind, 'recTest', 'https://old.invalid', ''), 'https://old.invalid')
    assert.equal(legacyReadDetailUrl(kind, 'recTest', 'https://old.invalid', secret), `/legacy-record/${kind}/recTest`)
    assert.equal(legacyReadDetailUrl(kind, null, null, secret), null)
    assert.equal(legacyReadDetailUrl(kind, '../../bad', 'https://old.invalid', secret), 'https://old.invalid')
  }
})

for (const [status, expected] of [[401, 403], [403, 403], [404, 404], [410, 404], [500, 502]] as const) {
  test(`client maps old failure ${status} without returning credential-bearing provider text`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response('secret=private-provider-error', { status }))
    await assert.rejects(readLegacyRecord(config, 'quote', 'recTest', actor), (error: unknown) => error instanceof LegacyRecordError && error.status === expected && !error.message.includes('private-provider-error'))
  })
}

test('client refuses invalid origins, missing configuration, response mismatch and active content images', async (t) => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests++; assert.equal(init?.redirect, 'error')
    return Response.json({ kind: 'quote', recordId: 'recOther', fields: [], images: [] })
  })
  for (const invalid of [loadConfig({ NODE_ENV: 'test' }), { ...config, NODE_ENV: 'production' as const, LEGACY_QUOTE_PUBLIC_BASE_URL: 'http://old.invalid' }, { ...config, LEGACY_QUOTE_PUBLIC_BASE_URL: 'https://user:secret@old.invalid' }]) {
    await assert.rejects(readLegacyRecord(invalid, 'quote', 'recTest', actor), LegacyRecordError)
  }
  assert.equal(requests, 0)
  await assert.rejects(readLegacyRecord(config, 'quote', 'recTest', actor), /资料不完整/)
  await assert.rejects(readLegacyImage(config, 'quote', 'recTest', 'token', actor), /图片格式/)
})

test('client bounds response bodies and prevents redirect or transport errors from exposing assertions', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('x', { headers: { 'content-length': '99999999' } }))
  await assert.rejects(readLegacyRecord(config, 'quote', 'recTest', actor), /连接旧系统失败/)
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('x-aibj-assertion=must-not-appear') })
  await assert.rejects(readLegacyRecord(config, 'quote', 'recTest', actor), (error: unknown) => error instanceof Error && !error.message.includes('must-not-appear'))
})

test('legacy reads use an independent bounded deadline for the complete upstream response', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let signal: AbortSignal | undefined
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    signal = init?.signal as AbortSignal
    return await new Promise<Response>((_resolve, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted'))))
  })
  assert.equal(config.LEGACY_RECORD_REQUEST_TIMEOUT_MS, 60_000)
  const reading = readLegacyRecord({ ...config, EXTERNAL_REQUEST_TIMEOUT_MS: 1_000 }, 'quote', 'recTest', actor)
  const rejected = assert.rejects(reading, /连接旧系统失败或超时/)
  t.mock.timers.tick(59_999)
  assert.equal(signal?.aborted, false)
  t.mock.timers.tick(1)
  await rejected
  assert.equal(signal?.aborted, true)
})
