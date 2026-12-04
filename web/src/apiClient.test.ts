import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, BLOB_REQUEST_TIMEOUT_MS, fetchWithTimeout, JSON_REQUEST_TIMEOUT_MS, MAX_API_BLOB_BYTES, MAX_API_RESPONSE_BYTES, MULTIPART_REQUEST_TIMEOUT_MS, parseContentDispositionFileName, PRODUCTION_MEDIA_REQUEST_TIMEOUT_MS, readResponseBytesWithLimit, requestBlob, requestJson, requestJsonWithIdempotency, requestResilientJsonRead, requestTimeoutMs, RequestConnectionError, RequestTimeoutError, ResponseBodyTimeoutError, ResponseBodyTooLargeError, type JsonReadTiming } from './apiClient'

function replaceFetch(t: test.TestContext, implementation: typeof fetch) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = implementation
  t.after(() => { globalThis.fetch = originalFetch })
}

test('a stalled successful contract response is canceled and retried with its own request ID', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const observed: JsonReadTiming[] = []
  const attempts: Array<{ url: unknown; id: string | null }> = []
  let canceled = false
  replaceFetch(t, async (url, init) => {
    attempts.push({ url, id: new Headers(init?.headers).get('x-aibj-request-id') })
    if (attempts.length === 1) return new Response(new ReadableStream({ cancel() { canceled = true } }), { headers: { 'x-request-id': 'body-stalled' } })
    return Response.json({ records: ['recovered'] })
  })
  const url = '/api/supplier-contracts?page=2&status=issued'
  const response = requestResilientJsonRead(url, new AbortController().signal, timing => observed.push(timing))
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(15_000)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(canceled, true)
  assert.equal(attempts.length, 1)
  t.mock.timers.tick(100)
  assert.deepEqual(await response, { records: ['recovered'] })
  assert.deepEqual(attempts.map(item => item.url), [url, url])
  assert.ok(attempts[0].id && attempts[1].id && attempts[0].id !== attempts[1].id)
  assert.deepEqual(observed.map(({ requestId, attempt, status, outcome }) => ({ requestId, attempt, status, outcome })), [
    { requestId: 'body-stalled', attempt: 1, status: 200, outcome: 'receive-timeout' },
    { requestId: attempts[1].id, attempt: 2, status: 200, outcome: 'received' },
  ])
  assert.ok(observed.every(timing => timing.waitMs >= 0 && timing.receiveMs !== null))
})

test('canceling the current contract list read cancels a pending body without retry', async (t) => {
  const controller = new AbortController()
  const observed: JsonReadTiming[] = []
  let calls = 0
  let canceled = false
  replaceFetch(t, async () => {
    calls += 1
    return new Response(new ReadableStream({ cancel() { canceled = true } }))
  })
  const response = requestResilientJsonRead('/api/supplier-contracts?page=2', controller.signal, timing => observed.push(timing))
  await new Promise(resolve => setImmediate(resolve))
  controller.abort()
  await assert.rejects(response, { name: 'AbortError' })
  assert.equal(canceled, true)
  assert.equal(calls, 1)
  assert.deepEqual(observed, [])
})

test('requestBlob preserves export error details and request IDs', async (t) => {
  replaceFetch(t, (async () => new Response(JSON.stringify({ error: 'production_inventory_export_record_forbidden', details: 'SC202610270001', requestId: 'inventory-1' }), { status: 403 })) as typeof fetch)
  await assert.rejects(requestBlob('/api/production-workspace/inventory-export'), (error: unknown) => error instanceof ApiError && error.details === 'SC202610270001' && error.requestId === 'inventory-1')
})

test('requestJson returns JSON payloads and preserves API error metadata', async (t) => {
  replaceFetch(t, (async () => new Response(JSON.stringify({ value: 'ok' }), { status: 200 })) as typeof fetch)
  assert.deepEqual(await requestJson<{ value: string }>('/api/example'), { value: 'ok' })

  globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'example_failed', requestId: 'request-1' }), { status: 503 })) as typeof fetch
  await assert.rejects(
    requestJson('/api/example'),
    (reason: unknown) => reason instanceof ApiError && reason.code === 'example_failed' && reason.requestId === 'request-1',
  )
})

test('requestJson retries safe reads once the server reports a drain', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    if (calls === 1) return new Response(JSON.stringify({ error: 'server_draining', requestId: 'drain-1' }), { status: 503, headers: { 'retry-after': '0.1' } })
    return new Response(JSON.stringify({ value: 'recovered' }), { status: 200 })
  }) as typeof fetch)
  assert.deepEqual(await requestJson<{ value: string }>('/api/example'), { value: 'recovered' })
  assert.equal(calls, 2)
})

test('requestJson retries safe reads after a transient proxy gateway error', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    if (calls === 1) return new Response('<html>bad gateway</html>', { status: 502 })
    return new Response(JSON.stringify({ value: 'recovered' }), { status: 200 })
  }) as typeof fetch)
  assert.deepEqual(await requestJson<{ value: string }>('/api/example'), { value: 'recovered' })
  assert.equal(calls, 2)
})

test('requestJson retries safe reads when a transient gateway body times out', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    if (calls === 1) {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new ResponseBodyTimeoutError())
        },
      })
      return new Response(body, { status: 502 })
    }
    return new Response(JSON.stringify({ value: 'recovered' }), { status: 200 })
  }) as typeof fetch)
  assert.deepEqual(await requestJson<{ value: string }>('/api/example'), { value: 'recovered' })
  assert.equal(calls, 2)
})

test('requestJson never replays a write after a transient proxy gateway error', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    return new Response('<html>bad gateway</html>', { status: 502 })
  }) as typeof fetch)
  await assert.rejects(requestJson('/api/example', { method: 'POST' }), (reason: unknown) => reason instanceof ApiError && reason.status === 502)
  assert.equal(calls, 1)
})

test('requestJson retries safe reads after a transport failure', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    if (calls === 1) throw new TypeError('connection reset')
    return new Response(JSON.stringify({ value: 'recovered' }), { status: 200 })
  }) as typeof fetch)
  assert.deepEqual(await requestJson<{ value: string }>('/api/example'), { value: 'recovered' })
  assert.equal(calls, 2)
})

test('requestJson never replays a write after a transport failure', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    throw new TypeError('connection reset')
  }) as typeof fetch)
  await assert.rejects(requestJson('/api/example', { method: 'POST' }), RequestConnectionError)
  assert.equal(calls, 1)
})

test('requestJsonWithIdempotency replays a create after transport loss with the same key', async (t) => {
  let calls = 0
  const keys: string[] = []
  replaceFetch(t, (async (_input, init) => {
    calls += 1
    keys.push(new Headers(init?.headers).get('Idempotency-Key') ?? '')
    if (calls === 1) throw new TypeError('connection reset')
    return new Response(JSON.stringify({ records: [] }), { status: 200 })
  }) as typeof fetch)
  assert.deepEqual(await requestJsonWithIdempotency<{ records: unknown[] }>('/api/quotes', {
    method: 'POST', headers: { 'Idempotency-Key': 'quote-request-1' }, body: new FormData(),
  }), { records: [] })
  assert.equal(calls, 2)
  assert.deepEqual(keys, ['quote-request-1', 'quote-request-1'])
})

test('requestJsonWithIdempotency rebuilds multipart bodies after transport loss', async (t) => {
  let calls = 0
  let retryBody: FormData | null = null
  replaceFetch(t, (async (_input, init) => {
    calls += 1
    if (calls === 1) throw new TypeError('connection reset')
    retryBody = init?.body instanceof FormData ? init.body : null
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }) as typeof fetch)
  const body = new FormData()
  body.append('payload', JSON.stringify({ dxfFiles: [] }))
  body.append('dxfFiles', new Blob(['0 SECTION\n0 EOF'], { type: 'application/dxf' }), 'cut.dxf')

  assert.deepEqual(await requestJsonWithIdempotency<{ ok: boolean }>('/api/quotes/q1/production-orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'production-order-request-1' },
    body,
  }), { ok: true })
  assert.equal(calls, 2)
  const replayedBody = retryBody as FormData | null
  assert.ok(replayedBody)
  assert.equal(replayedBody.get('payload'), JSON.stringify({ dxfFiles: [] }))
  const dxf = replayedBody.get('dxfFiles')
  assert.ok(dxf instanceof Blob)
  assert.equal((dxf as Blob).size, 15)
  assert.equal((dxf as File).name, 'cut.dxf')
})

test('requestJsonWithIdempotency does not replay a create after a request timeout', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    throw new RequestTimeoutError()
  }) as typeof fetch)
  await assert.rejects(
    requestJsonWithIdempotency('/api/quotes', { method: 'POST', headers: { 'Idempotency-Key': 'quote-timeout-1' }, body: new FormData() }),
    RequestTimeoutError,
  )
  assert.equal(calls, 1)
})

test('multipart JSON requests wait longer than ordinary JSON requests', () => {
  assert.equal(requestTimeoutMs({}), JSON_REQUEST_TIMEOUT_MS)
  assert.equal(requestTimeoutMs({ method: 'POST' }), JSON_REQUEST_TIMEOUT_MS)
  assert.equal(requestTimeoutMs({ method: 'POST', body: new FormData() }), MULTIPART_REQUEST_TIMEOUT_MS)
  assert.equal(requestTimeoutMs({ method: 'PATCH', body: new FormData() }, '/api/production-workspace/order-1'), 10 * 60_000)
  assert.equal(requestTimeoutMs({ method: 'PATCH', body: new FormData() }, '/api/quotes/quote-1'), MULTIPART_REQUEST_TIMEOUT_MS)
})

test('production media uploads have a bounded ten minute request deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let finish!: (response: Response) => void
  replaceFetch(t, ((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    finish = resolve
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })) as typeof fetch)
  const body = new FormData()
  body.append('sampleImages', new File(['video'], 'slow-video.mov', { type: 'video/quicktime' }))
  const pending = requestJson('/api/production-workspace/media-order', { method: 'PATCH', body }).catch((error: unknown) => error)
  assert.equal(requestTimeoutMs({ method: 'PATCH', body }, '/api/production-workspace/media-order'), PRODUCTION_MEDIA_REQUEST_TIMEOUT_MS)
  t.mock.timers.tick(PRODUCTION_MEDIA_REQUEST_TIMEOUT_MS - 1)
  finish(new Response('{"ok":true}', { status: 200 }))
  assert.deepEqual(await pending, { ok: true })
})

test('production media uploads stop waiting after the bounded deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  replaceFetch(t, ((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })) as typeof fetch)
  const body = new FormData()
  body.append('sampleImages', new File(['video'], 'slow-video.mov', { type: 'video/quicktime' }))
  const pending = requestJson('/api/production-workspace/media-order', { method: 'PATCH', body })
  t.mock.timers.tick(PRODUCTION_MEDIA_REQUEST_TIMEOUT_MS)
  await assert.rejects(pending, RequestTimeoutError)
})

test('production media requests still honor explicit caller cancellation', async (t) => {
  replaceFetch(t, ((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })) as typeof fetch)
  const body = new FormData()
  body.append('moldImages', new File(['video'], 'mold.mov', { type: 'video/quicktime' }))
  const controller = new AbortController()
  const pending = requestJson('/api/production-workspace/media-order', { method: 'PATCH', body, signal: controller.signal })
  controller.abort(new Error('cancelled-by-caller'))
  await assert.rejects(pending, /cancelled-by-caller/)
})

test('blob downloads wait five minutes and allow 128MB workbooks', () => {
  assert.equal(BLOB_REQUEST_TIMEOUT_MS, 300_000)
  assert.equal(MAX_API_BLOB_BYTES, 128 * 1024 * 1024)
})

test('requestBlob allows a fifteen-minute export to receive headers after five minutes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let finish!: (response: Response) => void
  let calls = 0
  replaceFetch(t, ((_input, init) => new Promise<Response>((resolve, reject) => {
    calls += 1
    finish = resolve
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })) as typeof fetch)
  const pending = requestBlob('/api/labor-fee-confirmations/list-export-all', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  }, 900_000).then(result => ({ result }), (error: unknown) => ({ error }))
  t.mock.timers.tick(300_001)
  finish(new Response('xlsx', {
    headers: { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('工费审核全部.xlsx')}` },
  }))
  const outcome = await pending
  assert.ok('result' in outcome, 'the export must remain active after the ordinary five-minute deadline')
  const { result } = outcome
  assert.equal(result.fileName, '工费审核全部.xlsx')
  assert.equal(await result.blob.text(), 'xlsx')
  assert.equal(calls, 1)
})

test('requestBlob applies the selected timeout to both headers and success or error response bodies', async (t) => {
  const scheduled: number[] = []
  const originalSetTimeout = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', ((handler: (...args: unknown[]) => void, delay?: number) => {
    scheduled.push(delay ?? 0)
    return originalSetTimeout(handler, delay)
  }) as typeof setTimeout)
  replaceFetch(t, (async () => new Response('xlsx')) as typeof fetch)
  await requestBlob('/api/labor-fee-confirmations/list-export-all', {}, 900_000)
  assert.deepEqual(scheduled, [900_000, 900_000])

  scheduled.length = 0
  globalThis.fetch = (async () => new Response('{"error":"labor_list_export_busy"}', { status: 409 })) as typeof fetch
  await assert.rejects(requestBlob('/api/labor-fee-confirmations/list-export-all', {}, 900_000),
    (error: unknown) => error instanceof ApiError && error.code === 'labor_list_export_busy')
  assert.deepEqual(scheduled, [900_000, 900_000])

  scheduled.length = 0
  globalThis.fetch = (async () => new Response('xlsx')) as typeof fetch
  await requestBlob('/api/labor-fee-confirmations/reader-export')
  assert.deepEqual(scheduled, [300_000, 300_000])
})

test('requestBlob aborts once at the custom deadline and still honors caller cancellation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  let aborted = false
  replaceFetch(t, ((_input, init) => new Promise<Response>((_resolve, reject) => {
    calls += 1
    init?.signal?.addEventListener('abort', () => {
      aborted = true
      reject(init.signal?.reason)
    })
  })) as typeof fetch)
  const timedOut = assert.rejects(requestBlob('/api/labor-fee-confirmations/list-export-all', { method: 'POST' }, 900_000), RequestTimeoutError)
  t.mock.timers.tick(899_999)
  assert.equal(aborted, false)
  t.mock.timers.tick(1)
  await timedOut
  assert.equal(calls, 1)
  const controller = new AbortController()
  const cancelled = requestBlob('/api/labor-fee-confirmations/list-export-all', { method: 'POST', signal: controller.signal }, 900_000)
  controller.abort(new Error('export-cancelled-by-caller'))
  await assert.rejects(cancelled, /export-cancelled-by-caller/)
  assert.equal(calls, 2)
})

test('requestJsonWithIdempotency replays a PUT after a gateway response', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    if (calls === 1) return new Response('<html>bad gateway</html>', { status: 502 })
    return new Response(JSON.stringify({ comment: { id: 'c1' } }), { status: 200 })
  }) as typeof fetch)
  assert.deepEqual(await requestJsonWithIdempotency<{ comment: { id: string } }>('/api/quotes/q1/comments/c1', {
    method: 'PUT', headers: { 'Idempotency-Key': 'comment-edit-1' }, body: new FormData(),
  }), { comment: { id: 'c1' } })
  assert.equal(calls, 2)
})

test('requestJsonWithIdempotency replays a create after a gateway response', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    if (calls === 1) return new Response('<html>bad gateway</html>', { status: 502 })
    return new Response(JSON.stringify({ records: [] }), { status: 200 })
  }) as typeof fetch)
  assert.deepEqual(await requestJsonWithIdempotency<{ records: unknown[] }>('/api/quotes', {
    method: 'POST', headers: { 'Idempotency-Key': 'quote-request-2' }, body: new FormData(),
  }), { records: [] })
  assert.equal(calls, 2)
})

test('requestJson retries a write only after the API explicitly rejects it during a drain', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    if (calls === 1) return new Response(JSON.stringify({ error: 'server_draining', requestId: 'drain-write-1' }), { status: 503, headers: { 'retry-after': '0.1' } })
    return new Response(JSON.stringify({ value: 'committed' }), { status: 200 })
  }) as typeof fetch)
  assert.deepEqual(await requestJson<{ value: string }>('/api/example', { method: 'POST' }), { value: 'committed' })
  assert.equal(calls, 2)
})

test('requestJson does not retry a non-503 server drain error', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    return new Response(JSON.stringify({ error: 'server_draining', requestId: 'drain-invalid-status' }), { status: 409 })
  }) as typeof fetch)
  await assert.rejects(requestJson('/api/example', { method: 'POST' }), (reason: unknown) => reason instanceof ApiError && reason.code === 'server_draining')
  assert.equal(calls, 1)
})

test('requestJson accepts 204 responses but rejects malformed successful responses', async (t) => {
  replaceFetch(t, (async () => new Response(null, { status: 204 })) as typeof fetch)
  assert.equal(await requestJson<void>('/api/example'), undefined)

  globalThis.fetch = (async () => new Response('<!doctype html>', { status: 200, headers: { 'x-request-id': 'request-html-1' } })) as typeof fetch
  await assert.rejects(
    requestJson('/api/example'),
    (reason: unknown) => reason instanceof ApiError && reason.code === 'invalid_api_response' && reason.requestId === 'request-html-1',
  )
})

test('response readers enforce declared and streamed byte limits', async () => {
  await assert.rejects(
    readResponseBytesWithLimit(new Response(null, { headers: { 'content-length': '9' } }), 8),
    ResponseBodyTooLargeError,
  )
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(5))
      controller.enqueue(new Uint8Array(4))
      controller.close()
    },
  })
  await assert.rejects(readResponseBytesWithLimit(new Response(body), 8), ResponseBodyTooLargeError)
})

test('requestJson preserves the response-size error for oversized successful responses', async (t) => {
  replaceFetch(t, (async () => new Response(null, { status: 200, headers: { 'content-length': String(MAX_API_RESPONSE_BYTES + 1), 'x-request-id': 'oversized-response-1' } })) as typeof fetch)
  await assert.rejects(
    requestJson('/api/example'),
    (reason: unknown) => reason instanceof ResponseBodyTooLargeError && reason.requestId === 'oversized-response-1',
  )
})

test('fetchWithTimeout rejects slow requests with a readable timeout error', async (t) => {
  replaceFetch(t, ((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })) as typeof fetch)

  await assert.rejects(fetchWithTimeout('/api/slow', {}, 1), RequestTimeoutError)
})

test('production attempts retain a caller correlation ID even when no response headers arrive', async t => {
  let sent = ''
  replaceFetch(t, (async (_input, init) => {
    sent = new Headers(init?.headers).get('x-aibj-request-id') ?? ''
    return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
  }) as typeof fetch)
  await assert.rejects(fetchWithTimeout('/api/production-workspace/order-1', { method: 'PATCH' }, 1), reason => reason instanceof RequestTimeoutError && reason.requestId === sent && /^[0-9a-f-]{36}$/.test(sent))
  let externalHeaders: Headers | undefined
  globalThis.fetch = (async (_input, init) => { externalHeaders = new Headers(init?.headers); return new Response('{}') }) as typeof fetch
  await fetchWithTimeout('https://unrelated.example/api/production-workspace/order-1')
  assert.equal(externalHeaders?.has('x-aibj-request-id'), false)
})

test('all local business requests retain their attempt ID on connection loss, including the final read retry', async t => {
  const ids: string[] = []
  replaceFetch(t, (async (_input, init) => {
    ids.push(new Headers(init?.headers).get('x-aibj-request-id') ?? '')
    throw new TypeError('connection reset')
  }) as typeof fetch)
  await assert.rejects(requestJson('/api/quotes'), reason => reason instanceof RequestConnectionError && reason.requestId === ids.at(-1))
  assert.equal(ids.length, 3)
  assert.equal(new Set(ids).size, 3)
  assert.ok(ids.every(id => /^[0-9a-f-]{36}$/.test(id)))
})

test('a gateway without request headers or a broken response body retains the locally sent attempt ID', async t => {
  let sent = ''
  replaceFetch(t, (async (_input, init) => {
    sent = new Headers(init?.headers).get('x-aibj-request-id') ?? ''
    return new Response('<html>gateway unavailable</html>', { status: 502 })
  }) as typeof fetch)
  await assert.rejects(requestJson('/api/production-workspace/order-1', { method: 'PATCH' }), reason => reason instanceof ApiError && !!sent && reason.requestId === sent)
  globalThis.fetch = (async (_input, init) => {
    sent = new Headers(init?.headers).get('x-aibj-request-id') ?? ''
    return new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('body connection reset')) } }))
  }) as typeof fetch
  await assert.rejects(requestJson('/api/production-workspace/order-1', { method: 'PATCH' }), reason => reason instanceof RequestConnectionError && reason.requestId === sent)
  await assert.rejects(requestBlob('/api/supplier-contracts/export', { method: 'POST' }), reason => reason instanceof RequestConnectionError && reason.requestId === sent)
})

test('parseContentDispositionFileName prefers RFC 5987 UTF-8 names', () => {
  assert.equal(
    parseContentDispositionFileName("attachment; filename=\"supplier-contract.xlsx\"; filename*=UTF-8''%E4%BE%9B%E5%BA%94%E5%95%86%E5%90%88%E5%90%8C.xlsx"),
    '供应商合同.xlsx',
  )
  assert.equal(parseContentDispositionFileName('attachment; filename="plain.xlsx"'), 'plain.xlsx')
  assert.equal(parseContentDispositionFileName(null), null)
})

test('requestBlob returns the file without retrying drain or gateway errors', async (t) => {
  let calls = 0
  replaceFetch(t, (async () => {
    calls += 1
    return new Response(JSON.stringify({ error: 'server_draining' }), { status: 503, headers: { 'retry-after': '0.1' } })
  }) as typeof fetch)
  await assert.rejects(
    requestBlob('/api/supplier-contracts/export', { method: 'POST' }),
    (reason: unknown) => reason instanceof ApiError && reason.code === 'server_draining',
  )
  assert.equal(calls, 1)

  calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response('<html>bad gateway</html>', { status: 502 })
  }) as typeof fetch
  await assert.rejects(requestBlob('/api/example'), (reason: unknown) => reason instanceof ApiError && reason.status === 502)
  assert.equal(calls, 1)

  globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3]), {
    status: 200,
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': "attachment; filename*=UTF-8''%E4%BE%9B%E5%BA%94%E5%95%86%E5%90%88%E5%90%8C.xlsx",
    },
  })) as typeof fetch
  const result = await requestBlob('/api/supplier-contracts/export', { method: 'POST' })
  assert.equal(result.fileName, '供应商合同.xlsx')
  assert.equal(result.blob.size, 3)
})

test('requestBlob enforces the 128MB blob limit', async (t) => {
  replaceFetch(t, (async () => new Response(null, {
    status: 200,
    headers: { 'content-length': String(MAX_API_BLOB_BYTES + 1), 'x-request-id': 'blob-oversize-1' },
  })) as typeof fetch)
  await assert.rejects(
    requestBlob('/api/supplier-contracts/export'),
    (reason: unknown) => reason instanceof ResponseBodyTooLargeError && reason.requestId === 'blob-oversize-1',
  )
})

test('fetchWithTimeout preserves a caller cancellation reason', async (t) => {
  replaceFetch(t, ((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })) as typeof fetch)
  const controller = new AbortController()
  const cancelled = fetchWithTimeout('/api/cancelled', { signal: controller.signal }, 1_000)
  controller.abort(new Error('caller_cancelled'))

  await assert.rejects(cancelled, /caller_cancelled/)
})
