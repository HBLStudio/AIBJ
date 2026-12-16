import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { feishuMediaCache, feishuMediaCacheDirectory, readCachedFeishuMediaIfPresent, resetFeishuMediaCachesForTests } from './feishu-media-cache.js'
import { loadRemoteLaborListExportImage } from './labor-list-export-media.js'

const maxBytes = 32 * 1024 * 1024
const originalFetch = globalThis.fetch

async function setup(t: test.TestContext, timeout = 2_000) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-labor-export-media-'))
  const config = loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: 'test-export-app', FEISHU_APP_SECRET: 'test-only-secret',
    BUSINESS_DATA_DIR: directory,
  })
  config.EXTERNAL_REQUEST_TIMEOUT_MS = timeout
  const keepAlive = setTimeout(() => {}, 5_000)
  t.after(async () => {
    globalThis.fetch = originalFetch
    clearTimeout(keepAlive)
    resetFeishuMediaCachesForTests()
    await fs.rm(directory, { recursive: true, force: true })
  })
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const mock = (media: (url: string, init?: RequestInit) => Response | Promise<Response>,
    token?: (init?: RequestInit) => Response | Promise<Response>) => {
    globalThis.fetch = (async (input, init) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.includes('/auth/v3/tenant_access_token/internal')) {
        return token ? token(init) : Response.json({ code: 0, tenant_access_token: 'test-token' })
      }
      return media(url, init)
    }) as typeof fetch
  }
  return { config, calls, mock, originalFetch }
}

function stalledBody() {
  let cancelled = 0
  let reason: unknown
  let pulled!: () => void
  const waiting = new Promise<void>(resolve => { pulled = resolve })
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array([1])) },
    pull() { pulled() },
    cancel(cause) { cancelled += 1; reason = cause },
  })
  return { body, waiting, get cancelled() { return cancelled }, get reason() { return reason } }
}

for (const mode of ['timeout', 'caller'] as const) {
  test(`cancels the underlying reader after successful headers and one stalled byte: ${mode}`, { timeout: 3_000 }, async t => {
    const state = await setup(t, mode === 'timeout' ? 100 : 2_000)
    const stream = stalledBody()
    let downloadSignal: AbortSignal | null | undefined
    state.mock((_url, init) => {
      downloadSignal = init?.signal
      return new Response(stream.body, { headers: { 'content-type': 'image/png' } })
    })
    const caller = new AbortController()
    const reason = new Error('export-stopped-by-caller')
    const pending = loadRemoteLaborListExportImage(state.config, { fileToken: 'stalled-image' }, caller.signal)
    const rejected = assert.rejects(pending, mode === 'timeout'
      ? (error: unknown) => error instanceof DOMException && error.name === 'TimeoutError'
      : (error: unknown) => error === reason)
    await stream.waiting
    if (mode === 'caller') caller.abort(reason)
    await rejected
    assert.equal(stream.cancelled, 1)
    assert.equal(downloadSignal?.aborted, true)
    assert.equal(stream.reason, downloadSignal?.reason)
    assert.equal(stream.body.locked, false)
    assert.equal(state.calls.filter(call => call.url.includes('/download')).length, 1)
  })

  test(`closes a real local HTTP response that stalls after one byte: ${mode}`, { timeout: 3_000 }, async t => {
    const state = await setup(t, mode === 'timeout' ? 150 : 2_000)
    let started!: () => void
    let closed!: () => void
    const startedPromise = new Promise<void>(resolve => { started = resolve })
    const closedPromise = new Promise<void>(resolve => { closed = resolve })
    const server = http.createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'image/png', 'content-length': '100' })
      response.write(Buffer.from([1]))
      response.on('close', closed)
      started()
    })
    t.after(async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    state.mock((_url, init) => state.originalFetch(`http://127.0.0.1:${address.port}/stalled`, init))
    const caller = new AbortController()
    const reason = new Error('local-http-export-cancelled')
    const rejected = assert.rejects(
      loadRemoteLaborListExportImage(state.config, { fileToken: 'local-stream' }, caller.signal),
      mode === 'timeout'
        ? (error: unknown) => error instanceof DOMException && error.name === 'TimeoutError'
        : (error: unknown) => error === reason,
    )
    await startedPromise
    if (mode === 'caller') caller.abort(reason)
    await rejected
    await closedPromise
  })
}

test('reuses only the matching cached token and extra without requesting a tenant token', async t => {
  const state = await setup(t)
  const cached = { buffer: Buffer.from('cached-image'), contentType: 'image/png' }
  await feishuMediaCache(feishuMediaCacheDirectory(state.config)).load('token', 'read-context', async () => cached)
  state.mock(() => { throw new Error('network-must-not-be-used') })
  assert.deepEqual(await loadRemoteLaborListExportImage(state.config, { fileToken: 'token', extra: 'read-context' }, new AbortController().signal), cached)
  assert.equal(state.calls.length, 0)
})

test('uses the extra-only media path, preserves binary content and does not fill the shared cache', async t => {
  const state = await setup(t)
  await feishuMediaCache(feishuMediaCacheDirectory(state.config)).load('tok/1', 'other-context',
    async () => ({ buffer: Buffer.from('wrong-context'), contentType: 'image/jpeg' }))
  state.mock((_url, init) => {
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token')
    assert.ok(init?.signal instanceof AbortSignal)
    return new Response(new Uint8Array([0, 255, 1]), { headers: { 'content-type': 'image/bmp' } })
  })
  const ref = { fileToken: 'tok/1', extra: 'read+context' }
  const result = await loadRemoteLaborListExportImage(state.config, ref, new AbortController().signal)
  assert.deepEqual([...result.buffer], [0, 255, 1])
  assert.equal(result.contentType, 'image/bmp')
  assert.equal(state.calls[1]?.url, 'https://open.feishu.cn/open-apis/drive/v1/medias/tok%2F1/download?extra=read%2Bcontext')
  assert.equal(await readCachedFeishuMediaIfPresent(state.config, ref.fileToken, ref.extra), null)
})

test('falls back from media 404 to files only when extra is absent and cancels the discarded body', async t => {
  const state = await setup(t)
  const discarded = stalledBody()
  state.mock(url => url.includes('/medias/')
    ? new Response(discarded.body, { status: 404 })
    : new Response(new Uint8Array(Buffer.from('from-files'))))
  const result = await loadRemoteLaborListExportImage(state.config, { fileToken: 'token' }, new AbortController().signal)
  assert.equal(result.buffer.toString(), 'from-files')
  assert.equal(result.contentType, 'application/octet-stream')
  assert.deepEqual(state.calls.slice(1).map(call => new URL(call.url).pathname), [
    '/open-apis/drive/v1/medias/token/download', '/open-apis/drive/v1/files/token/download',
  ])
  assert.equal(discarded.cancelled, 1)
})

test('never falls back from an extra path or a forbidden response', async t => {
  for (const options of [{ extra: 'read-context', status: 404 }, { extra: undefined, status: 403 }]) {
    const state = await setup(t)
    state.mock(() => new Response('failed', { status: options.status }))
    await assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'token', extra: options.extra },
      new AbortController().signal), /labor_list_export_image_unavailable/)
    assert.equal(state.calls.filter(call => call.url.includes('/download')).length, 1)
  }
})

test('retries the known frequency limit three attempts at most, without trying the files path', async t => {
  for (const succeeds of [true, false]) {
    const state = await setup(t)
    let mediaCalls = 0
    state.mock(url => {
      assert.ok(url.includes('/medias/'))
      mediaCalls += 1
      return succeeds && mediaCalls === 3
        ? new Response('image')
        : Response.json({ code: 99991400 }, { status: 400 })
    })
    const pending = loadRemoteLaborListExportImage(state.config, { fileToken: 'token' }, new AbortController().signal)
    if (succeeds) assert.equal((await pending).buffer.toString(), 'image')
    else await assert.rejects(pending, /labor_list_export_image_unavailable/)
    assert.equal(mediaCalls, 3)
  }
})

test('cancels a stalled frequency-limit error body instead of hanging or retrying', { timeout: 3_000 }, async t => {
  const state = await setup(t, 100)
  const stream = stalledBody()
  state.mock(() => new Response(stream.body, { status: 400, headers: { 'content-type': 'application/json' } }))
  await assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'token' }, new AbortController().signal),
    (error: unknown) => error instanceof DOMException && error.name === 'TimeoutError')
  assert.equal(stream.cancelled, 1)
  assert.equal(state.calls.length, 2)
})

test('rejects declared and streamed image sizes above 32MiB and cancels their readers', async t => {
  for (const declared of [true, false]) {
    const state = await setup(t)
    let cancelled = 0
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(declared ? 1 : maxBytes + 1)) },
      cancel() { cancelled += 1 },
    })
    state.mock(() => new Response(body, { headers: declared ? { 'content-length': String(maxBytes + 1) } : {} }))
    await assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'too-large' }, new AbortController().signal),
      /labor_list_export_too_large/)
    assert.equal(cancelled, 1)
    assert.equal(body.locked, false)
  }
})

test('accepts exactly 32MiB, rejects empty images and checks the cached size as well', async t => {
  const state = await setup(t)
  state.mock(() => new Response(new Uint8Array(maxBytes)))
  assert.equal((await loadRemoteLaborListExportImage(state.config, { fileToken: 'at-limit' }, new AbortController().signal)).buffer.length, maxBytes)
  state.mock(() => new Response(null))
  await assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'empty' }, new AbortController().signal),
    /labor_list_export_image_unavailable/)
  await feishuMediaCache(feishuMediaCacheDirectory(state.config)).load('cached-large', undefined,
    async () => ({ buffer: Buffer.alloc(maxBytes + 1), contentType: 'image/png' }))
  await assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'cached-large' }, new AbortController().signal),
    /labor_list_export_too_large/)
})

test('already-aborted callers do not request a token or download', async t => {
  const state = await setup(t)
  state.mock(() => { throw new Error('network-must-not-be-used') })
  const caller = new AbortController()
  const reason = new Error('already-cancelled')
  caller.abort(reason)
  await assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'token' }, caller.signal), error => error === reason)
  assert.equal(state.calls.length, 0)
})

test('cancellation during token acquisition stops the export before any image fetch', async t => {
  const state = await setup(t)
  let tokenStarted!: () => void
  const started = new Promise<void>(resolve => { tokenStarted = resolve })
  let finishToken!: (response: Response) => void
  state.mock(() => { throw new Error('download-must-not-start') }, () => {
    tokenStarted()
    return new Promise<Response>(resolve => { finishToken = resolve })
  })
  const caller = new AbortController()
  const reason = new Error('cancelled-during-token')
  const rejected = assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'token' }, caller.signal), error => error === reason)
  await started
  caller.abort(reason)
  await rejected
  finishToken(Response.json({ tenant_access_token: 'test-token' }))
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(state.calls.length, 1)
})

test('token wait shares the same deadline as the rest of the export', { timeout: 10_000 }, async t => {
  const state = await setup(t, 2_000)
  let tokenStarted!: () => void
  const started = new Promise<void>(resolve => { tokenStarted = resolve })
  let finishToken!: (response: Response) => void
  state.mock(() => { throw new Error('download-must-not-start') },
    () => new Promise<Response>(resolve => { finishToken = resolve; tokenStarted() }))
  const pending = loadRemoteLaborListExportImage(state.config, { fileToken: 'token' }, new AbortController().signal)
  const rejected = assert.rejects(pending,
    (error: unknown) => error instanceof DOMException && error.name === 'TimeoutError')
  await started
  await rejected
  finishToken(Response.json({ tenant_access_token: 'test-token' }))
  assert.equal(state.calls.length, 1)
})

test('aborting a reader rejects even when the underlying cancellation promise never settles', { timeout: 3_000 }, async t => {
  const state = await setup(t)
  let waiting!: () => void
  const readStarted = new Promise<void>(resolve => { waiting = resolve })
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array([1])) },
    pull() { waiting() },
    cancel() { cancelled = true; return new Promise<void>(() => {}) },
  })
  state.mock(() => new Response(body))
  const caller = new AbortController()
  const reason = new Error('cancel-does-not-wait-for-source')
  const rejected = assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'pending-cancel' }, caller.signal),
    error => error === reason)
  await readStarted
  caller.abort(reason)
  await rejected
  assert.equal(cancelled, true)
  assert.equal(body.locked, false)
})

test('caller cancellation aborts the independent fetch while response headers are pending', async t => {
  const state = await setup(t)
  let started!: () => void
  const headersPending = new Promise<void>(resolve => { started = resolve })
  let aborted = false
  state.mock((_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => { aborted = true; reject(init.signal?.reason) }, { once: true })
    started()
  }))
  const caller = new AbortController()
  const reason = new Error('cancelled-before-headers')
  const rejected = assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'pending-headers' }, caller.signal),
    error => error === reason)
  await headersPending
  caller.abort(reason)
  await rejected
  assert.equal(aborted, true)
})

test('cancels frequency-limit backoff without issuing the next request', async t => {
  const state = await setup(t)
  state.config.NODE_ENV = 'production'
  let responded!: () => void
  const firstResponse = new Promise<void>(resolve => { responded = resolve })
  state.mock(() => {
    responded()
    return Response.json({ code: 99991400 }, { status: 400 })
  })
  const caller = new AbortController()
  const reason = new Error('cancelled-during-backoff')
  const rejected = assert.rejects(loadRemoteLaborListExportImage(state.config, { fileToken: 'rate-limited' }, caller.signal),
    error => error === reason)
  await firstResponse
  await new Promise<void>(resolve => setImmediate(resolve))
  caller.abort(reason)
  await rejected
  assert.equal(state.calls.filter(call => call.url.includes('/download')).length, 1)
})
