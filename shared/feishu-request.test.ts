import assert from 'node:assert/strict'
import test from 'node:test'
import { FeishuRequestError, fetchFeishuResponse, retryAfterMilliseconds } from './feishu-request.js'

test('Retry-After preserves seconds and HTTP dates, including waits over fifteen minutes', () => {
  const now = Date.parse('2026-11-17T00:00:00Z')
  assert.equal(retryAfterMilliseconds('3600', now), 3600000)
  assert.equal(retryAfterMilliseconds('Tue, 17 Nov 2026 00:02:00 GMT', now), 120000)
  assert.equal(retryAfterMilliseconds(null, now), 60000)
  assert.equal(retryAfterMilliseconds('not-a-date', now), 60000)
  assert.equal(new FeishuRequestError(200, 99991400, 'limited', '120').retryAfterMs, 120000)
  assert.equal(new FeishuRequestError(403, 99991401, 'forbidden', '120').message, 'forbidden')
})

test('deadline settles even when a substitute transport ignores its abort signal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.mock.method(globalThis, 'fetch', async () => new Promise<Response>(() => {}))
  const check = assert.rejects(fetchFeishuResponse('https://synthetic.invalid', {}, 20, response => response.json()), /external_request_timeout/)
  t.mock.timers.tick(20)
  await check
})

test('caller cancellation remains connected throughout body consumption', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const caller = new AbortController()
  let signal: AbortSignal | undefined
  t.mock.method(globalThis, 'fetch', async (_: unknown, init?: RequestInit) => {
    signal = init!.signal!
    return new Response(new ReadableStream({ start(controller) {
      signal!.addEventListener('abort', () => controller.error(signal!.reason), { once: true })
    } }))
  })
  const reason = new Error('synthetic_caller_cancelled')
  const running = fetchFeishuResponse('https://synthetic.invalid', { signal: caller.signal }, 100, response => response.text())
  await Promise.resolve()
  caller.abort(reason)
  await assert.rejects(running, error => error === reason)
  assert.equal(signal?.aborted, true)
})

test('an already cancelled caller does not contact the transport', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({}) })
  await assert.rejects(fetchFeishuResponse('https://synthetic.invalid', { signal: AbortSignal.abort(new Error('cancelled')) }, 20, response => response.json()), /cancelled/)
  assert.equal(calls, 0)
})

test('success releases the deadline and caller abort listener', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let signal: AbortSignal | undefined
  const caller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (_: unknown, init?: RequestInit) => {
    signal = init!.signal!
    return Response.json({ ok: true })
  })
  assert.deepEqual(await fetchFeishuResponse('https://synthetic.invalid', { signal: caller.signal }, 20, response => response.json()), { ok: true })
  caller.abort()
  t.mock.timers.tick(30)
  assert.equal(signal?.aborted, false)
})
