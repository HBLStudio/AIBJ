import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { request } from 'node:http'
import test from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { WpsOriginalImage, WpsOriginalRequest } from './wps-image-originals'
import { readWpsImageStream } from '../web/src/productionWpsImageStream'
import { WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'

async function persistentHelper(t: test.TestContext, extra: Record<string, unknown> = {}) {
  const { createWpsHelperServer } = await import('./wps-image-helper-server')
  const { createWpsHelperSettingsStore } = await import('./wps-image-helper-settings')
  const origin = 'https://quote.example', other = 'https://other.example'
  const directory = mkdtempSync(path.join(os.tmpdir(), 'wps-trust-'))
  const settings = createWpsHelperSettingsStore(path.join(directory, 'settings.json'), [origin, other])
  const server = createWpsHelperServer({ origins: [origin, other], settings, read: async () => [], ...extra })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  })
  const post = (route: string, value: unknown = {}, source = origin, token = '') => fetch(base + route, {
    method: 'POST', headers: { Origin: source, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(value),
  })
  const nonce = async (site = '') => {
    const html = await (await fetch(base + (site ? '/authorize?origin=' + encodeURIComponent(site) : '/'))).text()
    return /data-nonce="([a-f0-9]+)"/.exec(html)![1]!
  }
  const grant = async (remember = true, site = origin) => {
    const response = await post('/grant', { origin: site, nonce: await nonce(site), remember }, base)
    assert.equal(response.status, 200)
    return (await response.json() as { token: string }).token
  }
  return { directory, settings, origin, other, server, base, post, nonce, grant }
}

test('the authorized helper streams a 32MB original exactly and sends an explicit completion marker', async t => {
  const reference = 'file:///C:/Temp/ksohtml/clip_cell_image2.png'
  const bytes = Buffer.alloc(32 * 1024 * 1024, 7)
  const h = await persistentHelper(t, { read: async (_request: WpsOriginalRequest, onImage?: (image: WpsOriginalImage) => Promise<void>) => {
    assert.ok(onImage)
    await onImage({ reference, name: 'clip_cell_image2.png', bytes, width: 1, height: 1 })
    return []
  } })
  const token = await h.grant()
  const response = await h.post('/images', { references: [reference], stream: true }, h.origin, token)
  assert.equal(response.status, 200)
  const files = await readWpsImageStream(response, [reference])
  assert.deepEqual(Buffer.from(await files[0]!.arrayBuffer()), bytes)
})

test('revoking trust during streamed originals prevents completion and discards the whole result', async t => {
  const reference = 'file:///C:/Temp/ksohtml/clip_cell_image2.png'
  let continueRead!: () => void
  const held = new Promise<void>(resolve => { continueRead = resolve })
  const h = await persistentHelper(t, { read: async (_request: WpsOriginalRequest, onImage?: (image: WpsOriginalImage) => Promise<void>) => {
    await onImage!({ reference, name: 'clip_cell_image2.png', bytes: Buffer.alloc(40), width: 1, height: 1 })
    await held
    return []
  } })
  const token = await h.grant()
  const response = await h.post('/images', { references: [reference], stream: true }, h.origin, token)
  assert.equal((await h.post('/revoke', {}, h.origin, token)).status, 200)
  continueRead()
  await assert.rejects(readWpsImageStream(response, [reference]), /授权|撤销/)
})

test('helper requires exact public origin, explicit one-time local approval and revocable temporary token', async () => {
  const { createWpsHelperServer } = await import('./wps-image-helper-server')
  let reads = 0, now = 0
  const origin = 'https://quote.example'
  const server = createWpsHelperServer({ origins: [origin], now: () => now, read: async () => { reads++; return [{ name: 'clip_cell_image2.png', reference: 'file:///x', base64: 'AQID', width: 1, height: 1 }] } })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (url: string, body: unknown = {}, token = '', source = origin) => fetch(base + url, { method: 'POST', headers: { Origin: source, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) })
  try {
    assert.equal((await fetch(base + '/health')).status, 200)
    assert.equal((await post('/images')).status, 401)
    assert.equal((await post('/images', {}, '', 'https://evil.example')).status, 403)
    const wrongHost = await new Promise<number>(resolve => {
      const req = request(base + '/health', { headers: { Host: 'evil.example' } }, res => { res.resume(); resolve(res.statusCode!) })
      req.end()
    })
    assert.equal(wrongHost, 403)
    assert.equal((await fetch(base + '/authorize?origin=https://evil.example')).status, 403)
    const page = await fetch(base + '/authorize?origin=' + encodeURIComponent(origin))
    assert.equal(page.headers.get('x-frame-options'), 'DENY')
    const html = await page.text()
    assert.match(html, /授权此网站/)
    const nonce = /data-nonce="([a-f0-9]+)"/.exec(html)![1]!
    const grant = await post('/grant', { origin, nonce }, '', base)
    assert.equal(grant.status, 200)
    const { token } = await grant.json() as { token: string }
    assert.equal((await post('/grant', { origin, nonce }, '', base)).status, 403)
    assert.equal((await post('/images', {}, token, 'https://other.example')).status, 403)
    const result = await post('/images', {}, token)
    assert.equal(result.status, 200); assert.equal(result.headers.get('access-control-allow-origin'), origin)
    assert.equal(reads, 1)
    assert.equal((await post('/revoke', {}, token)).status, 200)
    assert.equal((await post('/images', {}, token)).status, 401)
    assert.equal(reads, 1)
    now = 200_000
    assert.equal((await post('/grant', { origin, nonce }, '', base)).status, 403)
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('denied requests and malformed JSON never read clipboard; CORS preflight is bounded', async () => {
  const { createWpsHelperServer } = await import('./wps-image-helper-server')
  const server = createWpsHelperServer({ origins: ['https://quote.example'], read: async () => { assert.fail('must not read'); return [] } })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const preflight = await fetch(base + '/images', { method: 'OPTIONS', headers: { Origin: 'https://quote.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type', 'Access-Control-Request-Private-Network': 'true' } })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true')
    assert.equal((await fetch(base + '/images')).status, 404)
    assert.equal((await fetch(base + '/grant', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: '{' })).status, 400)
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('revocation while reading prevents the pending response from returning image bytes', async () => {
  const { createWpsHelperServer } = await import('./wps-image-helper-server')
  let finish!: () => void
  let entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const pending = new Promise<void>(resolve => { finish = resolve })
  const origin = 'https://quote.example'
  const server = createWpsHelperServer({ origins: [origin], read: async () => { entered(); await pending; return [{ base64: 'private' }] } })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (route: string, value: unknown, source: string, token = '') => fetch(base + route, { method: 'POST', headers: { Origin: source, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(value) })
  try {
    const html = await (await fetch(base + '/authorize?origin=' + encodeURIComponent(origin))).text()
    const nonce = /data-nonce="([a-f0-9]+)"/.exec(html)![1]!
    const { token } = await (await post('/grant', { origin, nonce }, base)).json() as { token: string }
    const response = post('/images', {}, origin, token)
    await started
    assert.equal((await post('/images', {}, origin, token)).status, 409)
    assert.equal((await post('/revoke', {}, origin, token)).status, 200)
    finish()
    const result = await response
    assert.equal(result.status, 401)
    assert.doesNotMatch(await result.text(), /private/)
  } finally { finish(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('malformed request target is rejected without stopping the helper', async () => {
  const { createWpsHelperServer } = await import('./wps-image-helper-server')
  const server = createWpsHelperServer({ origins: [], read: async () => [] })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(base, { path: '//[' }, res => { res.resume(); resolve(res.statusCode!) })
      req.setTimeout(1000, () => req.destroy(new Error('helper did not reject malformed target')))
      req.on('error', reject); req.end()
    })
    assert.equal(status, 400)
    assert.equal((await fetch(base + '/health')).status, 200)
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('unused approval pages, idle tokens and maximum lifetime expire independently', async () => {
  const { createWpsHelperServer } = await import('./wps-image-helper-server')
  let now = 0
  const origin = 'https://quote.example'
  const server = createWpsHelperServer({ origins: [origin], now: () => now, read: async () => [] })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const nonce = async () => /data-nonce="([a-f0-9]+)"/.exec(await (await fetch(base + '/authorize?origin=' + encodeURIComponent(origin))).text())![1]!
  const grant = (nonce: string) => fetch(base + '/grant', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ origin, nonce }) })
  const images = (token: string) => fetch(base + '/images', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: '{}' })
  try {
    const expired = await nonce(); now += 120_001
    assert.equal((await grant(expired)).status, 403)
    const idle = await (await grant(await nonce())).json() as { token: string }
    now += 30 * 60_000 + 1
    assert.equal((await images(idle.token)).status, 401)
    const live = await (await grant(await nonce())).json() as { token: string }
    const created = now
    for (let i = 0; i < 19; i++) { now += 25 * 60_000; assert.equal((await images(live.token)).status, 200) }
    now = created + 8 * 3600_000 + 1
    assert.equal((await images(live.token)).status, 401)
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('remembered exact origins recover sessions after idle expiry and restart without clipboard reads', async t => {
  let now = 0
  const h = await persistentHelper(t, { now: () => now, read: async () => { assert.fail('must not read clipboard'); return [] } })
  assert.equal((await (await fetch(h.base + '/health')).json() as { version: string }).version, WPS_HELPER_VERSION)
  assert.equal((await h.post('/session')).status, 401)
  assert.equal((await h.post('/session', {}, 'https://evil.example')).status, 403)
  const preflight = await fetch(h.base + '/session', { method: 'OPTIONS', headers: { Origin: h.origin } })
  assert.equal(preflight.status, 204)
  const temporary = await h.grant(false)
  assert.equal((await h.post('/session')).status, 401)
  const remembered = await h.grant()
  assert.deepEqual(h.settings.get().trustedOrigins, [h.origin])
  now += 30 * 60_000 + 1
  assert.equal((await h.post('/images', {}, h.origin, remembered)).status, 401)
  assert.equal((await h.post('/images', {}, h.origin, temporary)).status, 401)
  const recovered = await h.post('/session')
  assert.equal(recovered.status, 200)
  assert.match((await recovered.json() as { token: string }).token, /^[a-f0-9]{64}$/)
  assert.equal((await h.post('/session', {}, h.other)).status, 401)
  assert.equal((await h.post('/session', { remember: true })).status, 400)
  const { createWpsHelperServer } = await import('./wps-image-helper-server')
  const restarted = createWpsHelperServer({ origins: [h.origin], settings: h.settings, read: async () => { assert.fail('no initialization read'); return [] } })
  await new Promise<void>(resolve => restarted.listen(0, '127.0.0.1', resolve))
  try {
    const base = `http://127.0.0.1:${(restarted.address() as AddressInfo).port}`
    assert.equal((await fetch(base + '/session', { method: 'POST', headers: { Origin: h.origin, 'Content-Type': 'application/json' }, body: '{}' })).status, 200)
  } finally { restarted.closeAllConnections(); await new Promise<void>(resolve => restarted.close(() => resolve())) }
})

test('revoking one token removes all same-origin tokens and persistent trust, preserving other sites', async t => {
  let entered!: () => void, finish!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const pending = new Promise<void>(resolve => { finish = resolve })
  t.after(() => finish())
  const h = await persistentHelper(t, { read: async () => { entered(); await pending; return [{ base64: 'private' }] } })
  const first = await h.grant(), second = await h.grant()
  await h.grant(true, h.other)
  const response = h.post('/images', {}, h.origin, second)
  await started
  assert.equal((await h.post('/revoke', {}, h.origin, first)).status, 200)
  finish()
  const result = await response
  assert.equal(result.status, 401)
  assert.doesNotMatch(await result.text(), /private/)
  assert.equal((await h.post('/images', {}, h.origin, second)).status, 401)
  assert.equal((await h.post('/session')).status, 401)
  assert.equal((await h.post('/session', {}, h.other)).status, 200)
  assert.deepEqual(h.settings.get().trustedOrigins, [h.other])
})

test('local management shows required startup, rejects disabling it and keeps local trust controls', async t => {
  const calls: boolean[] = []
  const h = await persistentHelper(t, { setStartAtLogin: async (enabled: boolean) => { calls.push(enabled) } })
  const token = await h.grant()
  const page = await fetch(h.base + '/')
  const html = await page.text()
  assert.match(html, /记住的网站/)
  assert.match(html, /https:\/\/quote\.example/)
  assert.match(html, /撤销网站信任/)
  assert.match(html, /开机后台启动.*必备/)
  assert.doesNotMatch(html, /id="startup"|<input/)
  assert.match(html, /退出本次运行/)
  assert.doesNotMatch(html, /退出助手并撤销全部授权/)
  const nonce = await h.nonce()
  assert.equal((await h.post('/startup', { nonce, enabled: true })).status, 403)
  assert.equal((await h.post('/startup', { nonce, enabled: 'yes' }, h.base)).status, 400)
  const valid = await h.nonce()
  assert.equal((await h.post('/startup', { nonce: valid, enabled: true }, h.base)).status, 200)
  assert.deepEqual(calls, [true])
  assert.equal(h.settings.get().startAtLogin, true)
  assert.equal((await h.post('/startup', { nonce: valid, enabled: false }, h.base)).status, 403)
  const disabled = await h.post('/startup', { nonce: await h.nonce(), enabled: false }, h.base)
  assert.equal(disabled.status, 400)
  assert.match((await disabled.json()).error, /必备项/)
  assert.deepEqual(calls, [true])
  assert.equal(h.settings.get().startAtLogin, true)
  assert.equal((await h.post('/manage/revoke', { nonce: await h.nonce(), origin: h.origin }, h.base)).status, 200)
  assert.equal((await h.post('/images', {}, h.origin, token)).status, 401)
  assert.equal((await h.post('/session')).status, 401)
  assert.deepEqual(h.settings.get().trustedOrigins, [])
})

test('local quit preserves remembered trust while blocking pending image response', async t => {
  let entered!: () => void, finish!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const pending = new Promise<void>(resolve => { finish = resolve })
  t.after(() => finish())
  const h = await persistentHelper(t, { read: async () => { entered(); await pending; return [{ base64: 'private' }] } })
  const token = await h.grant()
  const response = h.post('/images', {}, h.origin, token)
  await started
  assert.equal((await h.post('/quit', { nonce: await h.nonce() }, h.base)).status, 200)
  finish()
  const result = await response
  assert.equal(result.status, 401)
  assert.doesNotMatch(await result.text(), /private/)
  assert.deepEqual(h.settings.get().trustedOrigins, [h.origin])
})

test('grant checkbox is explicit and failed startup never saves success', async t => {
  const h = await persistentHelper(t, { setStartAtLogin: async () => { throw new Error('private path') } })
  const html = await (await fetch(h.base + '/authorize?origin=' + encodeURIComponent(h.origin))).text()
  assert.match(html, /type="checkbox"/)
  assert.match(html, /记住此网站/)
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked/)
  const nonce = await h.nonce(h.origin)
  assert.equal((await h.post('/grant', { origin: h.origin, nonce, remember: 'true' }, h.base)).status, 400)
  assert.deepEqual(h.settings.get().trustedOrigins, [])
  const failure = await h.post('/startup', { nonce: await h.nonce(), enabled: true }, h.base)
  assert.equal(failure.status, 503)
  assert.doesNotMatch(await failure.text(), /private path/)
  assert.equal(h.settings.get().startAtLogin, false)
})

test('failed durable revocation blocks this run and leaves saved site available for retry', async t => {
  const h = await persistentHelper(t)
  const token = await h.grant()
  const lock = path.join(h.directory, 'settings.json.lock')
  writeFileSync(lock, 'busy')
  assert.equal((await h.post('/revoke', {}, h.origin, token)).status, 503)
  assert.equal((await h.post('/session')).status, 401)
  assert.equal((await h.post('/images', {}, h.origin, token)).status, 401)
  const html = await (await fetch(h.base + '/')).text()
  assert.match(html, /https:\/\/quote\.example/)
  rmSync(lock)
  assert.equal((await h.post('/manage/revoke', { nonce: await h.nonce(), origin: h.origin }, h.base)).status, 200)
  assert.deepEqual(h.settings.get().trustedOrigins, [])
})

test('revocation during a delayed request body prevents starting any clipboard read', async t => {
  const h = await persistentHelper(t, { read: async () => { assert.fail('revoked body must not read clipboard'); return [] } })
  const token = await h.grant()
  const req = request(h.base + '/images', { method: 'POST', headers: {
    Origin: h.origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Content-Length': 2,
  } })
  const result = new Promise<number>((resolve, reject) => {
    req.on('response', res => { res.resume(); resolve(res.statusCode!) })
    req.on('error', reject)
  })
  req.write('{')
  // Receiving the revoke response ensures the complete image body arrives only after revocation.
  assert.equal((await h.post('/revoke', {}, h.origin, token)).status, 200)
  req.end('}')
  assert.equal(await result, 401)
})

test('session and confirmation limits remain bounded and expire without reading clipboard', async t => {
  let now = 0
  const h = await persistentHelper(t, { now: () => now, read: async () => { assert.fail('must not read'); return [] } })
  await h.grant()
  for (let i = 1; i < 100; i++) assert.equal((await h.post('/session')).status, 200)
  assert.equal((await h.post('/session')).status, 429)
  now += 30 * 60_000 + 1
  assert.equal((await h.post('/session')).status, 200)
  for (let i = 0; i < 100; i++) assert.equal((await fetch(h.base + '/')).status, 200)
  assert.equal((await fetch(h.base + '/')).status, 429)
  now += 120_001
  assert.equal((await fetch(h.base + '/')).status, 200)
})

test('corrupt settings refuse new sessions or approval without clipboard reads or data loss', async t => {
  const h = await persistentHelper(t, { read: async () => { assert.fail('must not read'); return [] } })
  const nonce = await h.nonce(h.origin)
  writeFileSync(path.join(h.directory, 'settings.json'), '{')
  assert.equal((await h.post('/session')).status, 503)
  assert.equal((await h.post('/grant', { origin: h.origin, nonce, remember: true }, h.base)).status, 503)
  assert.equal((await fetch(h.base + '/')).status, 503)
  assert.equal((await fetch(h.base + '/health')).status, 200)
})

test('revoke invalidates pending approval nonce and delayed recovery session before they can issue tokens', async t => {
  const h = await persistentHelper(t, { read: async () => { assert.fail('must not read'); return [] } })
  const token = await h.grant(), nonce = await h.nonce(h.origin)
  const delayed = (route: string, value: unknown, source: string) => {
    const text = JSON.stringify(value)
    const req = request(h.base + route, { method: 'POST', headers: {
      Origin: source, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text),
    } })
    const response = new Promise<number>((resolve, reject) => {
      req.on('response', res => { res.resume(); resolve(res.statusCode!) })
      req.on('error', reject)
    })
    req.write(text.slice(0, -1))
    return { finish: () => req.end(text.slice(-1)), response }
  }
  const grant = delayed('/grant', { origin: h.origin, nonce, remember: true }, h.base)
  const session = delayed('/session', {}, h.origin)
  assert.equal((await h.post('/revoke', {}, h.origin, token)).status, 200)
  grant.finish(); session.finish()
  assert.equal(await grant.response, 403)
  assert.equal(await session.response, 401)
  assert.equal((await h.post('/grant', { origin: h.origin, nonce, remember: true }, h.base)).status, 403)
  assert.deepEqual(h.settings.get().trustedOrigins, [])
  assert.equal((await h.post('/session')).status, 401)
})

test('startup callback completion preserves a concurrent revocation and excludes a second startup change', async t => {
  let entered!: () => void, finish!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const pending = new Promise<void>(resolve => { finish = resolve })
  t.after(() => finish())
  const h = await persistentHelper(t, { setStartAtLogin: async () => { entered(); await pending } })
  const token = await h.grant()
  const startup = h.post('/startup', { nonce: await h.nonce(), enabled: true }, h.base)
  await started
  assert.equal((await h.post('/startup', { nonce: await h.nonce(), enabled: true }, h.base)).status, 409)
  const accepted = new Promise<void>(resolve => h.server.once('request', () => resolve()))
  const revoke = h.post('/revoke', {}, h.origin, token)
  await accepted
  finish()
  assert.equal((await revoke).status, 200)
  assert.equal((await startup).status, 200)
  assert.deepEqual(h.settings.get(), { version: 1, trustedOrigins: [], startAtLogin: true })
  assert.equal((await h.post('/session')).status, 401)
})

test('intentional quit notifies the installed supervisor before closing the helper', async t => {
  let quitRequests = 0
  const h = await persistentHelper(t, { onQuit: () => { quitRequests++ } })
  assert.equal((await h.post('/quit', { nonce: await h.nonce() }, h.base)).status, 200)
  assert.equal(quitRequests, 1)
})

test('queued remembered grant cannot restore trust after revocation while a management write is pending', async t => {
  let entered!: () => void, finish!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const pending = new Promise<void>(resolve => { finish = resolve })
  t.after(() => finish())
  const h = await persistentHelper(t, { setStartAtLogin: async () => { entered(); await pending } })
  const token = await h.grant(), nonce = await h.nonce(h.origin)
  const startup = h.post('/startup', { nonce: await h.nonce(), enabled: true }, h.base)
  await started
  const grant = h.post('/grant', { origin: h.origin, nonce, remember: true }, h.base)
  assert.equal((await h.post('/grant', { origin: h.origin, nonce, remember: true }, h.base)).status, 403)
  const accepted = new Promise<void>(resolve => h.server.once('request', () => resolve()))
  const revoke = h.post('/revoke', {}, h.origin, token)
  await accepted
  finish()
  assert.equal((await startup).status, 200)
  assert.equal((await grant).status, 403)
  assert.equal((await revoke).status, 200)
  assert.equal((await h.post('/session')).status, 401)
})
