import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { request } from 'node:http'
import test from 'node:test'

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
