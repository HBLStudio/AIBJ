import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { instrumentDbPool } from '../../shared/db-timing.js'
import { buildApp } from './app.js'

test('healthz stays live without a database connection', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const response = await app.inject({ method: 'GET', url: '/healthz' })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { status: 'ok' })
  await app.close()
})

test('valid browser attempt IDs match the response and malformed IDs are replaced', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  try {
    const id = '2c6727f4-7877-46fe-a596-03cc8a7263a9'
    const response = await app.inject({ url: '/healthz', headers: { 'x-aibj-request-id': id } })
    assert.equal(response.headers['x-request-id'], id)
    const missing = await app.inject({ url: '/api/trace-missing-route', headers: { 'x-aibj-request-id': id } })
    assert.equal(missing.statusCode, 404)
    assert.equal(missing.headers['x-request-id'], id)
    assert.equal(missing.json().requestId, id)
    const invalid = await app.inject({ url: '/healthz', headers: { 'x-aibj-request-id': 'invalid-log-content' } })
    assert.match(String(invalid.headers['x-request-id']), /^[0-9a-f-]{36}$/)
    assert.notEqual(invalid.headers['x-request-id'], 'invalid-log-content')
  } finally { await app.close() }
})

test('slow SQL timing links a safe fingerprint to its HTTP request without logging query values', async () => {
  const logs: Array<Record<string, unknown>> = []
  const client = {
    query: async (_sql: string, values?: unknown[]) => ({ rows: [{ value: values?.[0] }] }),
    release: () => undefined,
  }
  const pool = {
    options: { max: 1, idleTimeoutMillis: 30_000 },
    connect: async () => client,
    query: async function (this: { connect: () => Promise<typeof client> }, sql: string, values?: unknown[]) {
      const connected = await this.connect()
      try { return await connected.query(sql, values) }
      finally { connected.release() }
    },
  }
  const instrumented = instrumentDbPool(pool as never, { slowMs: 0, onSlow: (sample) => logs.push(sample) })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), instrumented)
  try {
    app.get<{ Params: { quoteId: string } }>('/api/trace-db/:quoteId', async (request) => {
      await (instrumented as never as { query: (sql: string, values: unknown[]) => Promise<unknown> })
        .query('SELECT $1::text AS value', [request.params.quoteId])
      return { ok: true }
    })
    const id = 'fdc9d22f-33dc-4577-bd77-bb5514dfb0e6'
    const response = await app.inject({ url: '/api/trace-db/quote-private-value?token=private-query-value', headers: { 'x-aibj-request-id': id } })
    assert.equal(response.statusCode, 200)
    const execute = logs.find((sample) => sample.phase === 'execute')
    assert.ok(execute)
    assert.equal(execute.requestId, id)
    assert.equal(execute.route, '/api/trace-db/:quoteId')
    assert.match(String(execute.fingerprint), /^[0-9a-f]{16}$/)
    assert.doesNotMatch(JSON.stringify(execute), /quote-private-value|private-query-value|SELECT \$1/)
    const wait = logs.find((sample) => sample.phase === 'wait')
    assert.ok(wait)
    assert.equal(wait.requestId, id)
    assert.equal(wait.route, '/api/trace-db/:quoteId')
    assert.equal(wait.fingerprint, execute.fingerprint)
    assert.equal(wait.operation, 'SELECT')
    assert.doesNotMatch(JSON.stringify(wait), /quote-private-value|private-query-value|SELECT \$1/)

    await (instrumented as never as { query: (sql: string, values?: unknown[]) => Promise<unknown> }).query('SELECT 1')
    const backgroundExecute = logs.filter((sample) => sample.phase === 'execute').at(-1)
    assert.equal(backgroundExecute?.requestId, undefined)
    assert.equal(backgroundExecute?.route, undefined)
  } finally { await app.close() }
})

test('queued pg-pool callback keeps the caller request context when released by another request', async () => {
  const logs: Array<Record<string, unknown>> = []
  let busy = false
  const pending: Array<(err: Error | undefined, client: typeof clientObj, release: () => void) => void> = []
  let releaseFirst!: () => void
  const firstInFlight = new Promise<void>((resolve) => { releaseFirst = resolve })
  const release = () => {
    const next = pending.shift()
    if (next) {
      // Simulate pg-pool invoking a queued callback synchronously during another request's release().
      next(undefined, clientObj, release)
      return
    }
    busy = false
  }
  const clientObj = {
    query: async (sql: string) => {
      if (sql === 'SELECT 1 AS readyz_probe') await firstInFlight
      return { rows: [{ ok: true }] }
    },
    release,
  }
  const pool = {
    options: { max: 1, idleTimeoutMillis: 30_000 },
    connect: function (cb?: (err: Error | undefined, client: typeof clientObj, done: () => void) => void) {
      if (cb) {
        if (!busy) {
          busy = true
          cb(undefined, clientObj, release)
        } else {
          pending.push(cb)
        }
        return
      }
      return new Promise((resolve) => {
        const deliver = (_err: Error | undefined, c: typeof clientObj) => resolve(c)
        if (!busy) {
          busy = true
          deliver(undefined, clientObj)
        } else {
          pending.push(deliver)
        }
      })
    },
    query: function (this: { connect: (cb: (err: Error | undefined, client: typeof clientObj, done: () => void) => void) => void }, sql: string) {
      return new Promise((resolve, reject) => {
        this.connect((err, client, done) => {
          if (err) { reject(err); return }
          client.query(sql).then((res) => { done(); resolve(res) }, (e) => { done(); reject(e) })
        })
      })
    },
  }
  const instrumented = instrumentDbPool(pool as never, { slowMs: 0, onSlow: (sample) => logs.push(sample) })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), instrumented)
  try {
    app.get('/api/trace-holder', async () => {
      await (instrumented as never as { query: (sql: string) => Promise<unknown> }).query('SELECT 1 AS readyz_probe')
      return { ok: true }
    })
    app.get('/api/trace-waiter', async () => {
      await (instrumented as never as { query: (sql: string) => Promise<unknown> }).query('SELECT 2 AS quote_list_probe')
      return { ok: true }
    })
    const holderId = '11111111-1111-4111-8111-111111111111'
    const waiterId = '22222222-2222-4222-8222-222222222222'
    const holderPromise = app.inject({ url: '/api/trace-holder', headers: { 'x-aibj-request-id': holderId } })
    await new Promise((r) => setTimeout(r, 15))
    const waiterPromise = app.inject({ url: '/api/trace-waiter', headers: { 'x-aibj-request-id': waiterId } })
    await new Promise((r) => setTimeout(r, 15))
    releaseFirst()
    const [holderRes, waiterRes] = await Promise.all([holderPromise, waiterPromise])
    assert.equal(holderRes.statusCode, 200)
    assert.equal(waiterRes.statusCode, 200)
    const executes = logs.filter((sample) => sample.phase === 'execute')
    assert.equal(executes.length, 2)
    assert.equal(executes[0]?.requestId, holderId)
    assert.equal(executes[0]?.route, '/api/trace-holder')
    assert.equal(executes[1]?.requestId, waiterId)
    assert.equal(executes[1]?.route, '/api/trace-waiter')
  } finally { await app.close() }
})

test('production does not expose the Swagger documentation route', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const response = await app.inject({ method: 'GET', url: '/docs/' })
  assert.equal(response.statusCode, 404)
  await app.close()
})

test('production auth config fails closed without a fixed OAuth redirect URI', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const response = await app.inject({ method: 'GET', url: '/api/auth/config', headers: { host: 'attacker.example' } })
  assert.equal(response.statusCode, 503)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'feishu_oauth_redirect_not_configured')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  await app.close()
})

test('OAuth start does not persist state when production redirect configuration is missing', async () => {
  const queries: string[] = []
  const pool = { query: async (sql: string) => { queries.push(sql); return { rows: [] } } } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/auth/feishu/start', headers: { host: 'attacker.example' } })
  assert.equal(response.statusCode, 503)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'feishu_oauth_redirect_not_configured')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  assert.equal(queries.length, 0)
  await app.close()
})

test('OAuth start binds the state to an HttpOnly browser cookie', async () => {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const pool = { query: async (sql: string, values?: unknown[]) => { queries.push({ sql, values }); return { rows: [], rowCount: 1 } } } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', PUBLIC_BASE_URL: 'http://127.0.0.1:5174', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/auth/feishu/start' })
  assert.equal(response.statusCode, 302)
  const state = new URL(response.headers.location ?? '').searchParams.get('state')
  assert.match(state ?? '', /^[A-Za-z0-9_-]{32}$/)
  const setCookie = response.headers['set-cookie'] ?? ''
  assert.match(String(setCookie), /test_session_oauth_state=/)
  assert.match(String(setCookie), /HttpOnly/)
  assert.equal(queries.length, 1)
  await app.close()
})

test('OAuth callback rejects a state presented by another browser', async () => {
  const pool = { query: async () => ({ rows: [], rowCount: 0 }) } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', PUBLIC_BASE_URL: 'http://127.0.0.1:5174', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/auth/feishu/callback?code=synthetic-code&state=synthetic-state', headers: { cookie: 'test_session_oauth_state=other-browser-state' } })
  assert.equal(response.statusCode, 400)
  assert.equal(response.json().error, 'invalid_oauth_state')
  await app.close()
})

test('readyz refuses traffic when the database is not configured', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const response = await app.inject({ method: 'GET', url: '/readyz' })
  assert.equal(response.statusCode, 503)
  assert.deepEqual(response.json(), { status: 'not_ready', reason: 'database_not_configured' })
  await app.close()
})

test('readyz identifies the release when a release id is configured', async () => {
  const pool = { query: async () => ({ rows: [{ '?column?': 1 }] }) } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', AIBJ_RELEASE_ID: '20260904-120000' }), pool)
  const response = await app.inject({ method: 'GET', url: '/readyz' })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().releaseId, '20260904-120000')
  await app.close()
})

test('maps multipart files limit to a readable image_too_many error', () => {
  const source = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  assert.match(source, /multipartLimitError/)
  assert.match(source, /image_too_many/)
})

test('drain tracking releases started responses on socket close', () => {
  const source = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  assert.match(source, /const startedResponses = new WeakSet<object>\(\)/)
  assert.match(source, /const inflightRequests = new Map<object/)
  assert.match(source, /request\.raw\.once\('close', releaseIfResponseStarted\)/)
  assert.match(source, /reply\.raw\.once\('close', releaseIfResponseStarted\)/)
  assert.match(source, /if \(startedResponses\.has\(request\)\) finishTrackedRequest\(request\)/)
  assert.match(source, /startedResponses\.add\(request\)/)
  assert.match(source, /sweepStartedDeadRequests/)
  assert.match(source, /setInterval\(sweepStartedDeadRequests, 250\)/)
})

test('internal drain rejects new traffic while allowing health checks', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', INTERNAL_DRAIN_TOKEN: '0123456789abcdef' }), null)
  const unauthorized = await app.inject({ method: 'POST', url: '/internal/drain', headers: { 'x-aibj-internal-token': 'wrong-token' } })
  assert.equal(unauthorized.statusCode, 404)
  const drain = await app.inject({ method: 'POST', url: '/internal/drain', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
  assert.equal(drain.statusCode, 200)
  assert.deepEqual(drain.json(), { draining: true, activeRequests: 0 })
  const health = await app.inject({ method: 'GET', url: '/healthz' })
  assert.equal(health.statusCode, 200)
  const ready = await app.inject({ method: 'GET', url: '/readyz' })
  assert.equal(ready.statusCode, 503)
  assert.deepEqual(ready.json(), { status: 'not_ready', reason: 'server_draining' })
  const blocked = await app.inject({ method: 'GET', url: '/api/auth/me' })
  assert.equal(blocked.statusCode, 503)
  assert.equal(blocked.headers['retry-after'], '1')
  assert.equal(blocked.json().error, 'server_draining')
  await app.close()
})

test('registered lifecycle drain rejects traffic before direct process shutdown', async () => {
  let shutdownDrain: (() => void) | undefined
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', INTERNAL_DRAIN_TOKEN: '0123456789abcdef' }),
    null,
    { registerDrain: (drain) => { shutdownDrain = drain } },
  )
  assert.ok(shutdownDrain)
  shutdownDrain()
  const blocked = await app.inject({ method: 'GET', url: '/api/auth/me' })
  assert.equal(blocked.statusCode, 503)
  assert.equal(blocked.headers['retry-after'], '1')
  await app.close()
})

test('registered lifecycle shutdown waits for in-flight requests before cleanup', async () => {
  let shutdownDrain: (() => void) | undefined
  let waitForDrain: (() => Promise<void>) | undefined
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791' }),
    null,
    {
      registerDrain: (drain) => { shutdownDrain = drain },
      registerDrainWait: (wait) => { waitForDrain = wait },
    },
  )
  let releaseRequest!: () => void
  app.get('/test-lifecycle-delay', async () => new Promise<{ status: string }>((resolve) => {
    releaseRequest = () => resolve({ status: 'completed' })
  }))
  const request = app.inject({ method: 'GET', url: '/test-lifecycle-delay' })
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.ok(shutdownDrain)
    assert.ok(waitForDrain)
    shutdownDrain()
    let resolved = false
    const drainWait = waitForDrain!().then(() => { resolved = true })
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(resolved, false)
    releaseRequest()
    assert.deepEqual((await request).json(), { status: 'completed' })
    await drainWait
    assert.equal(resolved, true)
  } finally {
    releaseRequest?.()
    await app.close()
  }
})

test('internal shutdown requests application cleanup after returning a response', async () => {
  let shutdownCalls = 0
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', INTERNAL_DRAIN_TOKEN: '0123456789abcdef' }),
    null,
    { requestShutdown: () => { shutdownCalls += 1 } },
  )
  const response = await app.inject({ method: 'POST', url: '/internal/shutdown', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { shuttingDown: true, activeRequests: 0 })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(shutdownCalls, 1)
  await app.close()
})

test('internal drain lets an in-flight request finish before the instance exits', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', INTERNAL_DRAIN_TOKEN: '0123456789abcdef' }), null)
  let releaseRequest!: () => void
  app.get('/test-drain-delay', async () => new Promise<{ status: string }>((resolve) => {
    releaseRequest = () => resolve({ status: 'completed' })
  }))
  const request = app.inject({ method: 'GET', url: '/test-drain-delay' })
  await new Promise<void>((resolve) => setImmediate(resolve))
  const drain = await app.inject({ method: 'POST', url: '/internal/drain', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
  assert.deepEqual(drain.json(), { draining: true, activeRequests: 1 })
  const blocked = await app.inject({ method: 'GET', url: '/api/auth/me' })
  assert.equal(blocked.statusCode, 503)
  releaseRequest()
  assert.deepEqual((await request).json(), { status: 'completed' })
  const status = await app.inject({ method: 'GET', url: '/internal/status', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
  assert.deepEqual(status.json(), { draining: true, activeRequests: 0 })
  await app.close()
})

test('internal drain lets an in-flight write finish while rejecting subsequent writes', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', INTERNAL_DRAIN_TOKEN: '0123456789abcdef' }), null)
  let completeWrite!: () => void
  app.post('/test-drain-write', async () => new Promise<{ status: string }>((resolve) => {
    completeWrite = () => resolve({ status: 'committed' })
  }))
  const inFlightWrite = app.inject({ method: 'POST', url: '/test-drain-write' })
  await new Promise<void>((resolve) => setImmediate(resolve))
  const drain = await app.inject({ method: 'POST', url: '/internal/drain', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
  assert.deepEqual(drain.json(), { draining: true, activeRequests: 1 })
  const rejectedWrite = await app.inject({ method: 'POST', url: '/test-drain-write' })
  assert.equal(rejectedWrite.statusCode, 503)
  assert.equal(rejectedWrite.json().error, 'server_draining')
  completeWrite()
  assert.deepEqual((await inFlightWrite).json(), { status: 'committed' })
  const status = await app.inject({ method: 'GET', url: '/internal/status', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
  assert.deepEqual(status.json(), { draining: true, activeRequests: 0 })
  await app.close()
})

test('internal drain keeps client-aborted work counted until its handler finishes', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', INTERNAL_DRAIN_TOKEN: '0123456789abcdef' }), null)
  let releaseRequest!: () => void
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  app.get('/test-drain-abort', async () => new Promise<{ status: string }>((resolve) => {
    releaseRequest = () => resolve({ status: 'completed' })
    markStarted()
  }))
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const controller = new AbortController()
  const request = fetch(`${address}/test-drain-abort`, { signal: controller.signal })
  try {
    await started
    controller.abort()
    await assert.rejects(request, { name: 'AbortError' })
    await new Promise<void>((resolve) => setTimeout(resolve, 25))
    const drain = await app.inject({ method: 'POST', url: '/internal/drain', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
    assert.deepEqual(drain.json(), { draining: true, activeRequests: 1 })
    releaseRequest()
    await new Promise<void>((resolve) => setImmediate(resolve))
    const status = await app.inject({ method: 'GET', url: '/internal/status', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
    assert.deepEqual(status.json(), { draining: true, activeRequests: 0 })
  } finally {
    releaseRequest()
    await app.close()
  }
})

test('internal drain releases after the response started if the client socket dies', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', INTERNAL_DRAIN_TOKEN: '0123456789abcdef' }), null)
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  app.get('/test-drain-send-then-die', async (_request, reply) => {
    const stream = new Readable({ read() {} })
    reply.header('content-type', 'application/octet-stream')
    stream.push('x')
    markStarted()
    return reply.send(stream)
  })
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const url = new URL(`${address}/test-drain-send-then-die`)
  try {
    await new Promise<void>((resolve, reject) => {
      const req = http.request({
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'GET',
      }, (res) => {
        res.once('data', () => {
          req.destroy()
          res.destroy()
          resolve()
        })
      })
      req.on('error', () => resolve())
      started.then(() => undefined).catch(reject)
      req.end()
    })
    await started
    await new Promise<void>((resolve) => setTimeout(resolve, 50))
    const drain = await app.inject({ method: 'POST', url: '/internal/drain', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
    assert.deepEqual(drain.json(), { draining: true, activeRequests: 0 })
  } finally {
    await app.close()
  }
})

test('drain sweep releases started responses whose sockets die after drain began', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', INTERNAL_DRAIN_TOKEN: '0123456789abcdef' }), null)
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  app.get('/test-drain-sweep-after-cutover', async (_request, reply) => {
    const stream = new Readable({ read() {} })
    reply.header('content-type', 'application/octet-stream')
    stream.push('x')
    markStarted()
    return reply.send(stream)
  })
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const url = new URL(`${address}/test-drain-sweep-after-cutover`)
  let req!: http.ClientRequest
  try {
    await new Promise<void>((resolve, reject) => {
      req = http.request({
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'GET',
      }, (res) => {
        res.once('data', () => resolve())
      })
      req.on('error', () => resolve())
      started.then(() => undefined).catch(reject)
      req.end()
    })
    await started
    const drain = await app.inject({ method: 'POST', url: '/internal/drain', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
    assert.deepEqual(drain.json(), { draining: true, activeRequests: 1 })
    req.destroy()
    await new Promise<void>((resolve) => setTimeout(resolve, 400))
    const status = await app.inject({ method: 'GET', url: '/internal/status', headers: { 'x-aibj-internal-token': '0123456789abcdef' } })
    assert.deepEqual(status.json(), { draining: true, activeRequests: 0 })
  } finally {
    req?.destroy()
    await app.close()
  }
})

test('SSE opened during drain is closed instead of escaping the connection registry', async () => {
  let releaseSession!: () => void
  let markSessionStarted!: () => void
  const sessionStarted = new Promise<void>((resolve) => { markSessionStarted = resolve })
  const sessionReleased = new Promise<void>((resolve) => { releaseSession = resolve })
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) {
        markSessionStarted()
        await sessionReleased
        return { rows: [{ union_id: 'union-test', name: 'Test', user_id: 'user-test', avatar_url: null, acting_as_role: null }] }
      }
      if (sql.includes('FROM role_assignments')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  let shutdownDrain: (() => void) | undefined
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    pool,
    { registerDrain: (drain) => { shutdownDrain = drain } },
  )
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const request = fetch(`${address}/api/quotes/events`, { headers: { cookie: 'test_session=session-test' } })
  try {
    await sessionStarted
    assert.ok(shutdownDrain)
    shutdownDrain()
    releaseSession()
    const response = await request
    assert.equal(response.status, 200)
    await response.text()
    const registry = (app as FastifyInstance & { __aibjSseConnections?: Set<unknown> }).__aibjSseConnections
    assert.equal(registry?.size, 0)
  } finally {
    releaseSession()
    await app.close()
  }
})

test('auth routes fail closed when persistence is unavailable', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const response = await app.inject({ method: 'GET', url: '/api/auth/me' })
  assert.equal(response.statusCode, 503)
  assert.deepEqual(response.json(), { error: 'auth_not_ready' })
  const avatar = await app.inject({ method: 'GET', url: '/api/users/on_test/avatar' })
  assert.equal(avatar.statusCode, 401)
  assert.deepEqual(avatar.json(), { error: 'unauthenticated' })
  await app.close()
})

test('inactive users cannot use an existing session', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: 'test_session=session-test' } })
  assert.equal(me.statusCode, 401)
  assert.deepEqual(me.json(), { error: 'unauthenticated' })
  const quote = await app.inject({ method: 'GET', url: '/api/quotes/quote-id/recognition', headers: { cookie: 'test_session=session-test' } })
  assert.equal(quote.statusCode, 401)
  assert.ok(queries.every((sql) => sql.includes('is_active = true')))
  await app.close()
})

test('unhandled route errors return a traceable but non-sensitive response', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const response = await app.inject({ method: 'GET', url: '/does-not-exist' })
  assert.equal(response.statusCode, 404)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'not_found')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  assert.equal(JSON.stringify(body).includes('stack'), false)
  await app.close()
})

test('quote routes require an authenticated session', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const lookup = await app.inject({ method: 'GET', url: '/api/quotes/rec_test/recognition' })
  assert.equal(lookup.statusCode, 401)
  assert.match(String(lookup.headers['x-request-id'] ?? ''), /^[0-9a-f-]{36}$/)
  const recognitionView = await app.inject({ method: 'POST', url: '/api/quotes/rec_test/recognition-view' })
  assert.equal(recognitionView.statusCode, 401)
  const reference = await app.inject({ method: 'GET', url: '/api/quotes/rec_test/references/%E9%93%BE%E6%9D%A1%E6%98%8E%E7%BB%86' })
  assert.equal(reference.statusCode, 401)
  const create = await app.inject({ method: 'POST', url: '/api/quotes' })
  assert.equal(create.statusCode, 401)
  const comments = await app.inject({ method: 'GET', url: '/api/quotes/rec_test/comments' })
  assert.equal(comments.statusCode, 401)
  const operationRecords = await app.inject({ method: 'GET', url: '/api/quotes/rec_test/operation-records' })
  assert.equal(operationRecords.statusCode, 401)
  const workflow = await app.inject({ method: 'POST', url: '/api/quotes/rec_test/actions', payload: { action: 'approve' } })
  assert.equal(workflow.statusCode, 401)
  const commentCreate = await app.inject({ method: 'POST', url: '/api/quotes/rec_test/comments' })
  assert.equal(commentCreate.statusCode, 401)
  const commentPatch = await app.inject({ method: 'PATCH', url: '/api/quotes/rec_test/comments/00000000-0000-4000-8000-000000000001', payload: { commentType: 'private' } })
  assert.equal(commentPatch.statusCode, 401)
  const commentPut = await app.inject({ method: 'PUT', url: '/api/quotes/rec_test/comments/00000000-0000-4000-8000-000000000001' })
  assert.equal(commentPut.statusCode, 401)
  const commentWithdraw = await app.inject({ method: 'POST', url: '/api/quotes/rec_test/comments/00000000-0000-4000-8000-000000000001/withdraw' })
  assert.equal(commentWithdraw.statusCode, 401)
  const notifications = await app.inject({ method: 'GET', url: '/api/notifications' })
  assert.equal(notifications.statusCode, 401)
  const markRead = await app.inject({ method: 'POST', url: '/api/notifications/00000000-0000-0000-0000-000000000000/read' })
  assert.equal(markRead.statusCode, 401)
  const markAllRead = await app.inject({ method: 'POST', url: '/api/notifications/read-all' })
  assert.equal(markAllRead.statusCode, 401)
  await app.close()
})

test('quote list dependency failures return a traceable 503', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) throw new Error('database_connection_lost')
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/quotes', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 503)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'quote_list_unavailable')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  assert.match(String(response.headers['x-request-id'] ?? ''), /^[0-9a-f-]{36}$/)
  await app.close()
})

test('sync candidate list dependency failures return a traceable 503', async () => {
  const target = {
    id: 'quote-id',
    owner_id: 'user-id',
    feishu_record_id: 'rec_quote',
    status: 'quote_review',
    payload: { fields: { 材质: 'S925', 款式: '戒指', 报价员: [{ union_id: 'on_test', name: '测试用户' }] } },
    updated_at: new Date(),
    created_at: new Date(),
    final_amount: '0',
    version: 1,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [target] }
      if (sql.includes('SELECT COUNT(*)::text AS total')) throw new Error('database_connection_lost')
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/quotes/rec_quote/sync-candidates', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 503)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'sync_candidates_load_failed')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  assert.match(String(response.headers['x-request-id'] ?? ''), /^[0-9a-f-]{36}$/)
  await app.close()
})

test('sync candidates reject quotes whose material cannot be synced', async () => {
  const target = {
    id: 'quote-id',
    owner_id: 'user-id',
    feishu_record_id: 'rec_quote',
    status: 'quote_review',
    payload: { fields: { 材质: '未知材质', 款式: '戒指', 报价员: [{ union_id: 'on_test', name: '测试用户' }] } },
    updated_at: new Date(),
    created_at: new Date(),
    final_amount: '0',
    version: 1,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [target] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/quotes/rec_quote/sync-candidates', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'sync_material_not_allowed' })
  await app.close()
})

test('sync draft creation dependency failures return a traceable 503', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) throw new Error('database_connection_lost')
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/rec_quote/sync-drafts', headers: { cookie: 'test_session=session-test' }, payload: { sourceRecordId: 'rec_source' } })
  assert.equal(response.statusCode, 503)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'sync_draft_create_failed')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  await app.close()
})

test('batch sync preview rejects mixing k-gold with S925 even when style matches', async () => {
  let quoteLookupCount = 0
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, user_id: 'quoter-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) {
        quoteLookupCount += 1
        return { rows: [{
          id: `quote-${quoteLookupCount}`, owner_id: 'sales-id', feishu_record_id: `rec_quote_${quoteLookupCount}`, status: 'quote_review',
          payload: { fields: { 材质: quoteLookupCount === 1 ? 'S925' : '10K', 款式: '戒指', 客户名称: '测试客户', 报价员: [{ union_id: 'on_quoter', name: '报价员' }] } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 1,
        }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST',
    url: '/api/quotes/batch-sync/preview',
    headers: { cookie: 'test_session=session-test' },
    payload: { recordIds: ['rec_quote_1', 'rec_quote_2'] },
  })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'batch_sync_material_style_mismatch' })
  await app.close()
})

test('batch sync preview allows mixed k-gold quotes with the same style', async () => {
  let quoteLookupCount = 0
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, user_id: 'quoter-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) {
        quoteLookupCount += 1
        return { rows: [{
          id: `quote-${quoteLookupCount}`, owner_id: 'sales-id', feishu_record_id: `rec_quote_${quoteLookupCount}`, status: 'quote_review',
          payload: { fields: { 材质: quoteLookupCount === 1 ? '10K' : '14K', 款式: '戒指', 客户名称: '测试客户', 报价员: [{ union_id: 'on_quoter', name: '报价员' }] } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 1,
        }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST',
    url: '/api/quotes/batch-sync/preview',
    headers: { cookie: 'test_session=session-test' },
    payload: { recordIds: ['rec_quote_1', 'rec_quote_2'] },
  })
  assert.equal(response.statusCode, 200)
  const body = response.json() as { style?: string; targets?: Array<{ material: string }> }
  assert.equal(body.style, '戒指')
  assert.deepEqual(body.targets?.map((target) => target.material), ['10K', '14K'])
  await app.close()
})

test('batch sync preview allows mixed S925 and copper quotes with the same style', async () => {
  let quoteLookupCount = 0
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, user_id: 'quoter-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) {
        quoteLookupCount += 1
        return { rows: [{
          id: `quote-${quoteLookupCount}`, owner_id: 'sales-id', feishu_record_id: `rec_quote_${quoteLookupCount}`, status: 'quote_review',
          payload: { fields: { 材质: quoteLookupCount === 1 ? 'S925' : '铜', 款式: '戒指', 客户名称: '测试客户', 报价员: [{ union_id: 'on_quoter', name: '报价员' }] } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 1,
        }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST',
    url: '/api/quotes/batch-sync/preview',
    headers: { cookie: 'test_session=session-test' },
    payload: { recordIds: ['rec_quote_1', 'rec_quote_2'] },
  })
  assert.equal(response.statusCode, 200)
  const body = response.json() as { style?: string; targets?: Array<{ material: string }> }
  assert.equal(body.style, '戒指')
  assert.deepEqual(body.targets?.map((target) => target.material), ['S925', '铜'])
  await app.close()
})

test('batch sync preview rejects different styles among allowed materials', async () => {
  let quoteLookupCount = 0
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, user_id: 'quoter-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) {
        quoteLookupCount += 1
        return { rows: [{
          id: `quote-${quoteLookupCount}`, owner_id: 'sales-id', feishu_record_id: `rec_quote_${quoteLookupCount}`, status: 'quote_review',
          payload: { fields: { 材质: 'S925', 款式: quoteLookupCount === 1 ? '戒指' : '吊坠', 客户名称: '测试客户', 报价员: [{ union_id: 'on_quoter', name: '报价员' }] } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 1,
        }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST',
    url: '/api/quotes/batch-sync/preview',
    headers: { cookie: 'test_session=session-test' },
    payload: { recordIds: ['rec_quote_1', 'rec_quote_2'] },
  })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'batch_sync_material_style_mismatch' })
  await app.close()
})

test('sales role cannot use quote sync endpoints', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, user_id: 'sales-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const headers = { cookie: 'test_session=session-test' }
  const responses = [
    await app.inject({ method: 'GET', url: '/api/quotes/rec_quote/sync-candidates', headers }),
    await app.inject({ method: 'POST', url: '/api/quotes/batch-sync/preview', headers, payload: { recordIds: ['rec_quote'] } }),
    await app.inject({ method: 'POST', url: '/api/quotes/rec_quote/sync-drafts', headers, payload: { sourceRecordId: 'rec_source' } }),
    await app.inject({ method: 'POST', url: '/api/quotes/rec_quote/sync-drafts/apply', headers, payload: { draftId: 'draft-id' } }),
  ]
  for (const response of responses) {
    assert.equal(response.statusCode, 403)
    assert.deepEqual(response.json(), { error: 'quote_sync_forbidden' })
  }
  await app.close()
})

test('sync draft apply persistence failures return a traceable 500', async () => {
  const target = {
    id: 'quote-id',
    owner_id: 'user-id',
    feishu_record_id: 'rec_quote',
    status: 'quote_review',
    payload: { fields: { 材质: 'S925', 款式: '戒指', 报价员: [{ union_id: 'on_test', name: '测试用户' }] } },
    updated_at: new Date(),
    created_at: new Date(),
    final_amount: '0',
    version: 1,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [target] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        if (sql === 'BEGIN') return { rows: [] }
        throw new Error('database_connection_lost')
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/rec_quote/sync-drafts/apply', headers: { cookie: 'test_session=session-test' }, payload: { draftId: 'draft-id' } })
  assert.equal(response.statusCode, 500)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'sync_draft_apply_failed')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  await app.close()
})

test('quote detail dependency failures return a traceable 503', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) throw new Error('database_connection_lost')
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/quotes/rec_quote', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 503)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'quote_detail_load_failed')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  await app.close()
})

test('reference table dependency failures return a traceable 503', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) throw new Error('database_connection_lost')
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/quotes/rec_quote/references/%E9%93%BE%E6%9D%A1%E6%98%8E%E7%BB%86', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 503)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'reference_table_load_failed')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  await app.close()
})

test('quote detail persistence failures return a traceable 500 instead of a validation error', async () => {
  const quote = {
    id: 'quote-id',
    owner_id: null,
    feishu_record_id: 'rec_quote',
    status: 'quote_review',
    payload: { fields: { 材质: 'S925', 款式: '戒指' } },
    updated_at: new Date(),
    created_at: new Date(),
    final_amount: '0',
    version: 1,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        if (sql === 'BEGIN') return { rows: [] }
        throw new Error('database_connection_lost')
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'PUT',
    url: '/api/quotes/rec_quote/detail-rows',
    headers: { cookie: 'test_session=session-test' },
    payload: { rows: [] },
  })
  assert.equal(response.statusCode, 500)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'quote_detail_save_failed')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  const invalid = await app.inject({
    method: 'PUT',
    url: '/api/quotes/rec_quote/detail-rows',
    headers: { cookie: 'test_session=session-test' },
    payload: { rows: [{ groupKey: 'not-editable', sourceType: 'custom' }] },
  })
  assert.equal(invalid.statusCode, 400)
  assert.deepEqual(invalid.json(), { error: 'detail_group_not_editable' })
  await app.close()
})

test('reference table view changes require a super administrator', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: '00000000-0000-0000-0000-000000000001' }] }
      }
      if (sql.includes('FROM role_assignments')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'PUT',
    url: '/api/reference-table-views/%E9%93%BE%E6%9D%A1%E8%A1%A8',
    headers: { cookie: 'test_session=session-test' },
    payload: { columnOrder: ['链条名称'], hiddenColumns: [] },
  })
  assert.equal(response.statusCode, 403)
  assert.deepEqual(response.json(), { error: 'super_admin_required' })
  await app.close()
})

test('reference table view can be read back by a super administrator', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('FROM reference_table_views')) return { rows: [{ column_order: ['规格', '名称'], hidden_columns: ['名称'] }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/reference-table-views/%E9%93%BE%E6%9D%A1%E8%A1%A8',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { columnOrder: ['规格', '名称'], hiddenColumns: ['名称'] })
  await app.close()
})

test('reference table view access requires a published operations policy even for an assigned super administrator', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/reference-table-views/%E9%93%BE%E6%9D%A1%E8%A1%A8',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 403)
  assert.deepEqual(response.json(), { error: 'super_admin_required' })
  await app.close()
})

test('auth me does not upsert users from the personnel table snapshot', () => {
  const source = fs.readFileSync(new URL('./feishu-auth.ts', import.meta.url), 'utf8')
  const meRoute = source.slice(source.indexOf("app.get('/api/auth/me'"), source.indexOf("app.post<{ Body: { roleCode?: string | null } }>('/api/auth/acting-role'"))
  assert.doesNotMatch(meRoute, /upsertLocalUser/)
  assert.doesNotMatch(meRoute, /INSERT INTO users/)
  assert.match(source, /app.post<{ Body: \{ roleCode\?: string \| null \} }>\('\/api\/auth\/acting-role'/)
  assert.match(source, /INSERT INTO audit_logs[\s\S]*'auth.acting_role'/)
})

test('acting role requires an actual super administrator', async () => {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const query = async (sql: string, values?: unknown[]) => {
      queries.push({ sql, values })
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) || sql.includes('FROM users WHERE id = $1 FOR UPDATE')) return { rows: [] }
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_user', name: '普通用户', avatar_url: null, acting_as_role: null, user_id: 'user-id' }] }
      if (sql.includes("r.code = 'super_admin'")) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/auth/acting-role', headers: { cookie: 'test_session=session-test' }, payload: { roleCode: 'sales' } })
  assert.equal(response.statusCode, 403)
  assert.deepEqual(response.json(), { error: 'super_admin_required' })
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE auth_sessions SET acting_as_role')), false)
  await app.close()
})

test('super administrator can act as any configured business role', async () => {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const query = async (sql: string, values?: unknown[]) => {
      queries.push({ sql, values })
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) || sql.includes('FROM users WHERE id = $1 FOR UPDATE')) return { rows: [] }
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }] }
      if (sql.includes("r.code = 'super_admin'")) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('UPDATE auth_sessions SET acting_as_role')) return { rows: [], rowCount: 1 }
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/auth/acting-role', headers: { cookie: 'test_session=session-test' }, payload: { roleCode: 'order_follower' } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { actingRoleCode: 'order_follower' })
  assert.deepEqual(queries.find(({ sql }) => sql.includes('UPDATE auth_sessions SET acting_as_role'))?.values, ['session-test', 'order_follower', 'on_admin'])
  assert.equal(queries.at(-1)?.sql, 'COMMIT')
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO audit_logs') && sql.includes('auth.acting_role')), true)
  assert.equal(queries.some(({ sql }) => sql.includes('r.code = $2')), false)
  await app.close()
})

test('admin user preview is restricted and groups roles and permissions', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('count(*)::text AS total') && sql.includes('FROM users')) return { rows: [{ total: '1' }] }
      if (sql.includes("r.code IN ('quoter', 'super_admin')")) return { rows: [] }
      if (sql.includes('FROM users') && sql.includes('LEFT JOIN role_assignments')) {
        return { rows: [
          { union_id: 'on_sales', name: '业务员甲', avatar_url: null, is_active: true, default_quoter_union_id: null, default_quoter_name: null, role_code: 'sales', role_name: '业务员', workspace: 'quotation', action_key: 'workspace.access', field_key: null, effect: 'allow' },
          { union_id: 'on_sales', name: '业务员甲', avatar_url: null, is_active: true, default_quoter_union_id: null, default_quoter_name: null, role_code: 'sales', role_name: '业务员', workspace: 'quotation', action_key: 'quote.edit', field_key: '产品描述', effect: 'allow' },
        ] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/admin/users', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { total: 1, page: 1, pageSize: 1, users: [{ unionId: 'on_sales', name: '业务员甲', avatarUrl: null, isActive: true, defaultQuoter: null, roles: [{ code: 'sales', name: '业务员' }], workspaceScopes: { read: [], edit: [] }, permissions: [
    { workspace: 'quotation', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' },
    { workspace: 'quotation', actionKey: 'quote.edit', fieldKey: '产品描述', effect: 'allow' },
  ] }], defaultQuoterOptions: [] })
  await app.close()

  const deniedPool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_user', name: '普通用户', avatar_url: null, user_id: 'user-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const deniedApp = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), deniedPool)
  const denied = await deniedApp.inject({ method: 'GET', url: '/api/admin/users', headers: { cookie: 'test_session=session-test' } })
  assert.equal(denied.statusCode, 403)
  assert.deepEqual(denied.json(), { error: 'operations_access_forbidden' })
  await deniedApp.close()
})

test('admin routes return a traceable 503 when the access check cannot reach the database', async () => {
  const pool = {
    query: async () => { throw new Error('database_connection_lost') },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/admin/metrics', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 503)
  assert.equal(response.json().error, 'admin_access_unavailable')
  assert.equal(typeof response.json().requestId, 'string')
  await app.close()
})

test('admin user list returns a traceable 503 when its database query fails', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('FROM users')) throw new Error('database_connection_lost')
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/admin/users', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 503)
  assert.deepEqual(response.json().error, 'admin_users_failed')
  assert.equal(typeof response.json().requestId, 'string')
  await app.close()
})

test('admin operations exposes queue metrics and retries a dead-letter job transactionally', async () => {
  const clientQueries: string[] = []
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes("status <> 'pending' OR available_at <= now()") && sql.includes('GROUP BY status')) {
        return { rows: [{ status: 'pending', count: '2', oldest_age_seconds: 12 }] }
      }
      if (sql.includes('FROM jobs GROUP BY status')) return { rows: [{ status: 'pending', count: '2', oldest_age_seconds: 12 }, { status: 'dead_letter', count: '1', oldest_age_seconds: 90 }] }
      if (sql.includes('FROM outbox_messages GROUP BY status')) return { rows: [{ status: 'pending', count: '1', oldest_age_seconds: 8 }] }
      if (sql.includes('FROM inbound_events GROUP BY status')) return { rows: [{ status: 'processed', count: '3', oldest_age_seconds: null }] }
      if (sql.includes('FROM inbound_events') && sql.includes('NOT EXISTS')) return { rows: [{ count: '0' }] }
      if (sql.includes("COALESCE(NULLIF(left(last_error, 160), ''), 'unknown_error')")) return { rows: [{ job_type: 'feishu.quote.sync', error_summary: 'RecordIdNotFound', count: '4', oldest_dead_lettered_at: new Date('2026-08-30T12:30:00.000Z'), latest_dead_lettered_at: new Date('2026-09-01T12:30:00.000Z') }] }
      if (sql.includes("dead_lettered_at >= now() - interval '24 hours'")) return { rows: [{ count: '0' }] }
      if (sql.includes("NULLIF(payload->>'eventId', '') IS NOT NULL")) return { rows: [{ count: '0', oldest_age_seconds: null }] }
      if (sql.includes("SELECT count(*)::text AS total FROM jobs WHERE status = 'dead_letter'")) return { rows: [{ total: '101' }] }
      if (sql.includes('LEFT JOIN quotes q ON q.id::text = j.payload')) return { rows: [{ id: 'job-id', job_type: 'feishu.quote.sync', attempts: 5, max_attempts: 5, last_error: 'timeout', created_at: new Date(), dead_lettered_at: new Date(), outbox_id: 'outbox-id', record_id: null, quote_id: null, quote_exists: false, quote_record_id: null }] }
      if (sql.includes("FROM jobs j LEFT JOIN outbox_messages")) return { rows: [{ status: 'pending', outbox_status: 'pending' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', user_id: 'admin-id' }] }
        if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
        if (sql.includes('SELECT j.id FROM jobs j')) return { rows: [{ id: 'job-id' }] }
        if (sql.includes('FOR UPDATE OF j')) return { rowCount: 1, rows: [{ id: 'job-id', job_type: 'feishu.reference.sync', last_error: 'reference_sync_revision_missing', outbox_id: 'outbox-id', record_id: 'recRef', quote_exists: false }] }
        if (sql.includes('RETURNING id')) return { rowCount: 1, rows: [{ id: 'job-id', outbox_id: 'outbox-id' }] }
        return { rowCount: 1, rows: [] }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const headers = { cookie: 'test_session=session-test' }
  const metrics = await app.inject({ method: 'GET', url: '/api/admin/metrics', headers })
  assert.equal(metrics.statusCode, 200)
  assert.equal(metrics.json().jobs.byStatus.dead_letter, 1)
  assert.equal(metrics.json().jobs.oldestPendingAgeSeconds, 12)
  assert.equal(metrics.json().health.level, 'attention')
  assert.equal(metrics.json().queue.active, 2)
  assert.equal(metrics.json().queue.oldestActiveAgeSeconds, 12)
  assert.equal(metrics.json().queue.deadLetter, 1)
  assert.equal(metrics.json().inbound.livePending, 0)
  assert.equal(metrics.json().deadLetterGroups[0]?.jobType, 'feishu.quote.sync')
  assert.equal(metrics.json().deadLetterGroups[0]?.jobTypeLabel, '报价同步')
  assert.equal(metrics.json().deadLetterGroups[0]?.errorSummary, 'RecordIdNotFound')
  assert.equal(metrics.json().deadLetterGroups[0]?.errorLabel, '飞书记录不存在')
  assert.equal(metrics.json().deadLetterGroups[0]?.count, 4)
  assert.equal(typeof metrics.json().deadLetterGroups[0]?.oldestDeadLetteredAt, 'string')
  assert.equal(typeof metrics.json().deadLetterGroups[0]?.latestDeadLetteredAt, 'string')
  const listed = await app.inject({ method: 'GET', url: '/api/admin/dead-letter-jobs?limit=10&page=999', headers })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().total, 101)
  assert.equal(listed.json().page, 11)
  assert.equal(listed.json().pageSize, 10)
  assert.equal(listed.json().jobs[0].id, 'job-id')
  assert.equal(listed.json().jobs[0].jobType, 'feishu.quote.sync')
  assert.equal(listed.json().jobs[0].jobTypeLabel, '报价同步')
  assert.equal(listed.json().jobs[0].outboxId, 'outbox-id')
  assert.equal(listed.json().jobs[0].retryable, true)
  const state = await app.inject({ method: 'GET', url: '/api/admin/jobs/00000000-0000-4000-8000-000000000001', headers })
  assert.deepEqual(state.json(), { jobId: '00000000-0000-4000-8000-000000000001', status: 'pending', outboxStatus: 'pending' })
  assert.equal(state.statusCode, 200)
  const retried = await app.inject({ method: 'POST', url: '/api/admin/jobs/00000000-0000-4000-8000-000000000001/retry', headers })
  assert.equal(retried.statusCode, 200)
  assert.deepEqual(retried.json(), { retried: true, jobId: 'job-id' })
  assert.equal(clientQueries[0], 'BEGIN')
  assert.equal(clientQueries[1]?.includes('FOR UPDATE OF j'), true)
  assert.ok(clientQueries.findIndex(sql => sql.includes('UPDATE jobs')) > clientQueries.findIndex(sql => sql.includes('SELECT j.id FROM jobs j')))
  assert.ok(clientQueries.findIndex(sql => sql.includes('UPDATE outbox_messages')) > clientQueries.findIndex(sql => sql.includes('UPDATE jobs')))
  assert.equal(clientQueries.at(-1), 'COMMIT')
  await app.close()
})

test('admin metrics ignore not-yet-due scheduled jobs when judging stall', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes("status <> 'pending' OR available_at <= now()") && sql.includes('GROUP BY status')) return { rows: [] }
      if (sql.includes('FROM jobs GROUP BY status')) return { rows: [{ status: 'pending', count: '1', oldest_age_seconds: 15100 }, { status: 'dead_letter', count: '19', oldest_age_seconds: null }] }
      if (sql.includes('FROM outbox_messages GROUP BY status')) return { rows: [] }
      if (sql.includes('FROM inbound_events GROUP BY status')) return { rows: [{ status: 'pending', count: '1511', oldest_age_seconds: 1_800_000 }] }
      if (sql.includes('FROM inbound_events') && sql.includes('NOT EXISTS')) return { rows: [{ count: '1511' }] }
      if (sql.includes("COALESCE(NULLIF(left(last_error, 160), ''), 'unknown_error')")) return { rows: [] }
      if (sql.includes("dead_lettered_at >= now() - interval '24 hours'")) return { rows: [{ count: '0' }] }
      if (sql.includes("NULLIF(payload->>'eventId', '') IS NOT NULL")) return { rows: [{ count: '0', oldest_age_seconds: null }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const metrics = await app.inject({ method: 'GET', url: '/api/admin/metrics', headers: { cookie: 'test_session=session-test' } })
  assert.equal(metrics.statusCode, 200)
  assert.equal(metrics.json().jobs.byStatus.pending, 1)
  assert.equal(metrics.json().jobs.oldestPendingAgeSeconds, null)
  assert.equal(metrics.json().queue.active, 0)
  assert.equal(metrics.json().queue.oldestActiveAgeSeconds, null)
  assert.equal(metrics.json().inbound.livePending, 0)
  assert.equal(metrics.json().inbound.residual, 1511)
  assert.equal(metrics.json().health.level, 'attention')
  assert.equal(metrics.json().health.title, '需要关注')
  await app.close()
})

test('admin metrics still flag due retrying jobs older than 30 minutes', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes("status <> 'pending' OR available_at <= now()") && sql.includes('GROUP BY status')) {
        return { rows: [{ status: 'retrying', count: '1', oldest_age_seconds: 2400 }] }
      }
      if (sql.includes('FROM jobs GROUP BY status')) return { rows: [{ status: 'pending', count: '1', oldest_age_seconds: 15100 }, { status: 'retrying', count: '1', oldest_age_seconds: 2400 }] }
      if (sql.includes('FROM outbox_messages GROUP BY status')) return { rows: [] }
      if (sql.includes('FROM inbound_events GROUP BY status')) return { rows: [] }
      if (sql.includes('FROM inbound_events') && sql.includes('NOT EXISTS')) return { rows: [{ count: '0' }] }
      if (sql.includes("COALESCE(NULLIF(left(last_error, 160), ''), 'unknown_error')")) return { rows: [] }
      if (sql.includes("dead_lettered_at >= now() - interval '24 hours'")) return { rows: [{ count: '0' }] }
      if (sql.includes("NULLIF(payload->>'eventId', '') IS NOT NULL")) return { rows: [{ count: '0', oldest_age_seconds: null }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const metrics = await app.inject({ method: 'GET', url: '/api/admin/metrics', headers: { cookie: 'test_session=session-test' } })
  assert.equal(metrics.statusCode, 200)
  assert.equal(metrics.json().queue.active, 1)
  assert.equal(metrics.json().queue.retrying, 1)
  assert.equal(metrics.json().queue.oldestActiveAgeSeconds, 2400)
  assert.equal(metrics.json().health.level, 'problem')
  assert.equal(metrics.json().health.title, '同步异常')
  await app.close()
})

test('admin dead-letter retry rolls back when the associated outbox is no longer retryable', async () => {
  const clientQueries: string[] = []
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', user_id: 'admin-id' }] }
        if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
        if (sql.includes('SELECT j.id FROM jobs j')) return { rows: [{ id: 'job-id' }] }
        if (sql.includes('FOR UPDATE OF j')) return { rowCount: 1, rows: [{ id: 'job-id', job_type: 'feishu.reference.sync', last_error: 'reference_sync_revision_missing', outbox_id: 'outbox-id', record_id: 'recRef', quote_exists: false }] }
        if (sql.includes('UPDATE jobs')) return { rowCount: 1, rows: [{ id: 'job-id', outbox_id: 'outbox-id' }] }
        if (sql.includes('UPDATE outbox_messages')) return { rowCount: 0, rows: [] }
        return { rowCount: 1, rows: [] }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST',
    url: '/api/admin/jobs/00000000-0000-4000-8000-000000000001/retry',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'dead_letter_outbox_not_retryable' })
  assert.equal(clientQueries[0], 'BEGIN')
  assert.equal(clientQueries[1]?.includes('FOR UPDATE OF j'), true)
  assert.ok(clientQueries.some(sql => sql.includes('UPDATE jobs')))
  assert.ok(clientQueries.some(sql => sql.includes('UPDATE outbox_messages')))
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  assert.equal(clientQueries.includes('COMMIT'), false)
  await app.close()
})

test('quote workflow requires a reason for return and transfer', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, user_id: 'quoter-id' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'return' } })
  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.json(), { error: 'reason_required' })
  await app.close()
})

test('quote assignees keep the full quoter list after return or cancelled return', async () => {
  for (const status of ['returned', 'business_confirmation'] as const) {
    const pool = {
      query: async (sql: string) => {
        if (sql.includes('FROM auth_sessions')) {
          return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
        }
        if (sql.includes('SELECT u.feishu_union_id AS union_id')) {
          return { rows: [{ union_id: 'on_quoter_a', name: '报价员甲', avatar_url: null }, { union_id: 'on_quoter_b', name: '报价员乙', avatar_url: 'avatar-b' }] }
        }
        if (sql.includes('AS review_count')) return { rows: [] }
        if (sql.includes('SELECT q.id, q.owner_id')) {
          return { rows: [{
            id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status,
            payload: { fields: { 退回标记: '退回业务' } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 2,
            salesperson_union_id: 'on_sales',
          }] }
        }
        if (sql.includes('default_quoter_union_id')) return { rows: [{ default_quoter_union_id: 'on_quoter_b' }] }
        throw new Error(`Unexpected query: ${sql}`)
      },
    } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    const response = await app.inject({ method: 'GET', url: '/api/quote-assignees?recordId=rec_quote', headers: { cookie: 'test_session=session-test' } })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), {
      users: [
        { unionId: 'on_quoter_a', name: '报价员甲', avatarUrl: null, quoteReviewCount: 0 },
        { unionId: 'on_quoter_b', name: '报价员乙', avatarUrl: 'avatar-b', quoteReviewCount: 0 },
      ],
      defaultUnionId: 'on_quoter_b',
    })
    await app.close()
  }
})

test('quote assignees list a dual-role user once', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      }
      if (sql.includes('SELECT u.feishu_union_id AS union_id')) {
        return { rows: [
          { union_id: 'on_huang', name: '黄彬琳', avatar_url: null },
          { union_id: 'on_huang', name: '黄彬琳', avatar_url: null },
          { union_id: 'on_ling', name: '黄晓玲', avatar_url: null },
        ] }
      }
      if (sql.includes('AS review_count')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/quote-assignees', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    users: [
      { unionId: 'on_huang', name: '黄彬琳', avatarUrl: null, quoteReviewCount: 0 },
      { unionId: 'on_ling', name: '黄晓玲', avatarUrl: null, quoteReviewCount: 0 },
    ],
    defaultUnionId: null,
  })
  const optionSql = queries.find((sql) => sql.includes('SELECT u.feishu_union_id AS union_id'))
  assert.equal(optionSql?.includes('EXISTS'), true)
  assert.equal(optionSql?.includes('JOIN role_assignments ra ON ra.user_id = u.id'), false)
  await app.close()
})

test('quote assignees attach quote_review counts by current quoter', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      }
      if (sql.includes('SELECT u.feishu_union_id AS union_id')) {
        return { rows: [
          { union_id: 'on_huang', name: '黄彬琳', avatar_url: null },
          { union_id: 'on_ling', name: '黄晓玲', avatar_url: null },
        ] }
      }
      if (sql.includes('AS review_count')) {
        return { rows: [
          { union_id: 'on_huang', review_count: '4' },
          { union_id: 'on_other', review_count: '9' },
        ] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/quote-assignees', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    users: [
      { unionId: 'on_huang', name: '黄彬琳', avatarUrl: null, quoteReviewCount: 4 },
      { unionId: 'on_ling', name: '黄晓玲', avatarUrl: null, quoteReviewCount: 0 },
    ],
    defaultUnionId: null,
  })
  const countSql = queries.find((sql) => sql.includes('AS review_count'))
  assert.equal(countSql?.includes("q.status = 'quote_review'"), true)
  assert.equal(countSql?.includes('deleted_at IS NULL'), true)
  assert.equal(countSql?.includes('{fields,报价员,0,union_id}'), true)
  await app.close()
})

test('batch submit preview keeps the single-action permission and status rules', async () => {
  let quoteLookupCount = 0
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('SELECT u.feishu_union_id AS union_id, u.name')) return { rows: [{ union_id: 'on_quoter', name: '报价员甲' }] }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('FROM role_assignments ra')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) {
        quoteLookupCount += 1
        return { rows: [{
          id: `quote-${quoteLookupCount}`, owner_id: 'sales-id', feishu_record_id: `rec_quote_${quoteLookupCount}`,
          status: quoteLookupCount === 1 ? 'business_confirmation' : 'quote_review',
          payload: { fields: { 款式: '戒指', 材质: 'S925', 客户名称: '测试客户' } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 1,
          salesperson_union_id: 'on_sales', salesperson_user_name: '业务员', salesperson_avatar_url: null,
        }] }
      }
      if (sql.includes('is_original = true')) return { rows: [] }
      if (sql.includes('default_quoter_union_id')) return { rows: [{ default_quoter_union_id: 'on_quoter' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST',
    url: '/api/quotes/batch-submit-review/preview',
    headers: { cookie: 'test_session=session-test' },
    payload: { recordIds: ['rec_quote_1', 'rec_quote_2'] },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    eligible: [{ recordId: 'rec_quote_1', item: '戒指 · S925', customer: '测试客户', style: '戒指', material: 'S925', status: '业务确认', targetUnionId: 'on_quoter', targetName: '报价员甲' }],
    excludedCount: 1,
  })
  await app.close()
})

test('batch submit preview excludes quotes whose recognition is still in progress', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('SELECT u.feishu_union_id AS union_id, u.name')) return { rows: [{ union_id: 'on_quoter', name: '报价员甲' }] }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('FROM role_assignments ra')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [{
        id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status: 'business_confirmation',
        payload: { fields: { 识别状态: '识别中', 款式: '戒指', 材质: 'S925', 客户名称: '测试客户' } },
        updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 1,
        salesperson_union_id: 'on_sales', salesperson_user_name: '业务员', salesperson_avatar_url: null,
      }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST', url: '/api/quotes/batch-submit-review/preview',
    headers: { cookie: 'test_session=session-test' }, payload: { recordIds: ['rec_quote'] },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { eligible: [], excludedCount: 1 })
  await app.close()
})

test('batch submit preview excludes quotes that are readable but not writable', async () => {
  let quoteLookupCount = 0
  const pool = {
    query: async (sql: string, values?: string[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('SELECT u.feishu_union_id AS union_id, u.name')) return { rows: [{ union_id: 'on_quoter', name: '报价员甲' }] }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'sales' }, { code: 'quoter' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('FROM role_assignments ra')) return { rows: [{ code: 'sales' }, { code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) {
        quoteLookupCount += 1
        return { rows: [{
          id: `quote-${quoteLookupCount}`, owner_id: quoteLookupCount === 1 ? 'sales-id' : 'other-user', feishu_record_id: `rec_quote_${quoteLookupCount}`,
          status: quoteLookupCount === 1 ? 'business_confirmation' : 'returned',
          payload: { fields: { 款式: '戒指', 材质: 'S925', 客户名称: '测试客户', 业务员: [{ id: quoteLookupCount === 1 ? 'on_sales' : 'on_other' }] } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 1,
          salesperson_union_id: quoteLookupCount === 1 ? 'on_sales' : 'on_other', salesperson_user_name: '业务员', salesperson_avatar_url: null,
        }] }
      }
      if (sql.includes('is_original = true')) return { rows: [] }
      if (sql.includes('quote_quoter_access')) return { rows: sql.includes('can_write = true') ? [] : [{}] }
      if (sql.includes('default_quoter_union_id')) return { rows: [{ default_quoter_union_id: 'on_quoter' }] }
      throw new Error(`Unexpected query: ${sql} ${JSON.stringify(values ?? [])}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST',
    url: '/api/quotes/batch-submit-review/preview',
    headers: { cookie: 'test_session=session-test' },
    payload: { recordIds: ['rec_quote_1', 'rec_quote_2'] },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    eligible: [{ recordId: 'rec_quote_1', item: '戒指 · S925', customer: '测试客户', style: '戒指', material: 'S925', status: '业务确认', targetUnionId: 'on_quoter', targetName: '报价员甲' }],
    excludedCount: 1,
  })
  await app.close()
})

test('quoter batch review preview only includes assigned quotes under review', async () => {
  let quoteLookupCount = 0
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, acting_as_role: null, user_id: 'quoter-id' }] }
      if (sql.includes('FROM role_assignments ra')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) {
        quoteLookupCount += 1
        return { rows: [{
          id: `quote-${quoteLookupCount}`, owner_id: null, feishu_record_id: `rec_quote_${quoteLookupCount}`,
          status: quoteLookupCount === 1 ? 'quote_review' : 'business_confirmation',
          payload: { fields: { 报价员: [{ id: 'on_quoter' }], 款式: '戒指', 材质: 'S925', 客户名称: '测试客户' } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 1,
        }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/batch-review/preview', headers: { cookie: 'test_session=session-test' }, payload: { recordIds: ['rec_quote_1', 'rec_quote_2'] } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    eligible: [{ recordId: 'rec_quote_1', item: '戒指 · S925', customer: '测试客户', style: '戒指', material: 'S925', status: '报价审核' }],
    excludedCount: 1,
  })
  await app.close()
})

test('quote workflow rejects malformed actions with a stable client error', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, user_id: 'quoter-id' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'not-supported' } })
  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.json(), { error: 'invalid_quote_action' })
  await app.close()
})

test('quote workflow rejects an acting role without an enabled policy', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: 'quoter', user_id: 'admin-id' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'approve' } })
  assert.equal(response.statusCode, 403)
  assert.deepEqual(response.json(), { error: 'quote_action_forbidden' })
  assert.equal(queries.some((sql) => sql.includes('FROM permission_policies') && sql.includes('p.role_code = $2')), true)
  await app.close()
})

test('quote workflow does not let an assigned super admin bypass a missing action policy', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'approve' } })
  assert.equal(response.statusCode, 403)
  assert.deepEqual(response.json(), { error: 'quote_action_forbidden' })
  await app.close()
})

test('quote workflow approves an assigned quote in one transaction', async () => {
  const clientQueries: string[] = []
  const urgentAt = new Date('2026-09-17T07:23:56.043Z')
  let auditBefore: unknown
  const quote = {
    id: 'quote-id', owner_id: null, feishu_record_id: 'rec_quote', status: 'quote_review',
    payload: { fields: { 报价员: [{ id: 'on_quoter', name: '报价员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, acting_as_role: null, user_id: 'quoter-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string, values?: unknown[]) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version, urgent_at: urgentAt }] }
        if (sql.includes('INSERT INTO audit_logs')) auditBefore = values?.[5]
        if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: quote.feishu_record_id }], rowCount: 1 }
        if (sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-id' }] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'approve' } })
  assert.equal(response.statusCode, 200)
  const body = response.json() as { ok: boolean; action: string; status: string; commentId: string | null; auditId: string; saveRecordId: string }
  assert.equal(body.ok, true)
  assert.equal(body.action, 'approve')
  assert.equal(body.status, 'approved')
  assert.equal(body.commentId, null)
  assert.match(body.auditId, /^[0-9a-f-]{36}$/)
  assert.match(body.saveRecordId, /^[0-9a-f-]{36}$/)
  assert.equal(clientQueries[0], 'BEGIN')
  assert.equal(clientQueries.some((sql) => sql.includes('SELECT status, payload, version') && sql.includes('FOR UPDATE')), true)
  assert.equal(clientQueries.some((sql) => sql.includes("UPDATE quotes SET status = $2")), true)
  assert.equal(clientQueries.some((sql) => sql.includes("INSERT INTO audit_logs")), true)
  assert.deepEqual(auditBefore, { status: 'quote_review', version: 3, urgentAt })
  assert.equal(clientQueries.some((sql) => sql.includes("INSERT INTO quote_save_records")), true)
  assert.equal(clientQueries.filter((sql) => sql.includes('INSERT INTO outbox_messages')).length, 1)
  assert.equal(clientQueries.some((sql) => sql.includes("INSERT INTO jobs")), true)
  assert.equal(clientQueries.at(-1), 'COMMIT')
  await app.close()
})

test('quote approval freezes the live silver price and saves the matching amount', async () => {
  const clientQueries: { sql: string; values?: unknown[] }[] = []
  const quote = {
    id: 'quote-id', owner_id: null, feishu_record_id: 'rec_quote', status: 'quote_review',
    payload: { fields: { 材质: 'S925', 款式: '戒指', 报价数量: '1', 银价: '13.000000', 银价来源: 'auto', 报价员: [{ id: 'on_quoter', name: '报价员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, acting_as_role: null, user_id: 'quoter-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string, values?: unknown[]) => {
        clientQueries.push({ sql, values })
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('FROM silver_price_periods')) return { rows: [{ id: 'p1', price: '11.500000', effective_at: '2026-11-16T01:40:30.000Z', ended_at: null }], rowCount: 1 }
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version, urgent_at: null }] }
        if (sql.includes('SELECT rows, version FROM quote_detail_sets')) return { rows: [], rowCount: 0 }
        if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: quote.feishu_record_id }], rowCount: 1 }
        if (sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-id' }], rowCount: 1 }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'approve' } })
  assert.equal(response.statusCode, 200, response.body)
  const statusUpdate = clientQueries.find(({ sql }) => sql.includes('UPDATE quotes SET status = $2'))
  assert.ok(statusUpdate)
  const payload = statusUpdate!.values![2] as { fields: Record<string, unknown> }
  assert.equal(payload.fields.银价, '11.500000')
  const calculationInsert = clientQueries.find(({ sql }) => sql.includes('INSERT INTO quote_calculations'))
  assert.ok(calculationInsert, 'approval must persist the recalculated amount')
  const savedCalculation = calculationInsert!.values![3] as { inputs: { fields: Record<string, unknown> } }
  assert.equal(savedCalculation.inputs.fields.银价, '11.500000')
  assert.equal(statusUpdate!.values![4], Number(calculationInsert!.values![2]).toFixed(2))
  await app.close()
})

test('quote workflow rolls back when the locked quote status changes', async () => {
  const clientQueries: string[] = []
  const quote = {
    id: 'quote-id', owner_id: null, feishu_record_id: 'rec_quote', status: 'quote_review',
    payload: { fields: { 报价员: [{ id: 'on_quoter', name: '报价员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, acting_as_role: null, user_id: 'quoter-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: 'approved', payload: quote.payload, version: 4 }] }
        if (sql.includes('FROM quote_quoter_access')) return { rows: [{ can_write: true }], rowCount: 1 }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'approve' } })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'quote_status_transition_invalid' })
  assert.equal(clientQueries[0], 'BEGIN')
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  assert.equal(clientQueries.includes('COMMIT'), false)
  await app.close()
})

test('quote workflow rolls back when the target quoter is not active', async () => {
  const clientQueries: string[] = []
  const quote = {
    id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status: 'business_confirmation',
    payload: { fields: { 业务员: [{ id: 'on_sales', name: '业务员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version }] }
        if (sql.includes('SELECT u.feishu_union_id, u.name')) return { rows: [] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'submit_review', targetUnionId: 'on_inactive_quoter' } })
  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.json(), { error: 'target_quoter_invalid' })
  assert.equal(clientQueries[0], 'BEGIN')
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  assert.equal(clientQueries.includes('COMMIT'), false)
  await app.close()
})

test('quote workflow submits a sales quote and enqueues the reviewer notification', async () => {
  const clientQueries: string[] = []
  const clientValues: unknown[][] = []
  const quote = {
    id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status: 'business_confirmation',
    payload: { fields: { 业务员: [{ id: 'on_sales', name: '业务员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string, values?: unknown[]) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (values) clientValues.push(values)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version }] }
        if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: quote.feishu_record_id }], rowCount: 1 }
        if (sql.includes('SELECT u.feishu_union_id, u.name')) return { rows: [{ feishu_union_id: 'on_quoter', name: '报价员' }] }
        if (sql.includes('RETURNING id')) return { rows: [{ id: 'projection-id' }] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session', PUBLIC_BASE_URL: 'https://example.test' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'submit_review', targetUnionId: 'on_quoter' } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json().status, 'quote_review')
  const quoteUpdate = clientValues.find((values) => values[0] === 'quote-id' && values[1] === 'quote_review')
  assert.equal((quoteUpdate?.[2] as { fields?: Record<string, unknown> } | undefined)?.fields?.业务状态, '报价审核')
  assert.equal(clientQueries.some((sql) => sql.includes('UPDATE quotes SET status = $2') && sql.includes('review_submitted_at = now()')), true)
  assert.equal(clientQueries.some((sql) => sql.includes('INSERT INTO notifications')), true)
  assert.equal(clientQueries.some((sql) => sql.includes('feishu.notification.quote.submit_review')), true)
  assert.equal(clientQueries.filter((sql) => sql.includes('INSERT INTO jobs')).length, 2)
  assert.equal(clientQueries.at(-1), 'COMMIT')
  await app.close()
})

test('quote workflow rejects submit_review when the locked quote is still recognizing', async () => {
  const clientQueries: string[] = []
  const quote = {
    id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status: 'business_confirmation',
    payload: { fields: { 业务员: [{ id: 'on_sales', name: '业务员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: { fields: { 识别状态: '识别中' } }, version: quote.version }] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' },
    payload: { action: 'submit_review', targetUnionId: 'on_quoter' },
  })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'quote_recognition_in_progress' })
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  assert.equal(clientQueries.some((sql) => sql.includes('UPDATE quotes SET status = $2')), false)
  await app.close()
})

test('quote workflow persists return and transfer actions with comments and access changes', async () => {
  for (const action of ['return', 'transfer'] as const) {
    const clientQueries: string[] = []
    const clientValues: unknown[][] = []
    const quote = {
      id: 'quote-id', owner_id: null, feishu_record_id: 'rec_quote', status: 'quote_review',
      payload: { fields: { 报价员: [{ id: 'on_quoter', name: '报价员' }], 业务员: [{ id: 'on_sales', name: '业务员' }] } },
      salesperson_union_id: 'on_sales',
      updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
    }
    const pool = {
      query: async (sql: string) => {
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, acting_as_role: null, user_id: 'quoter-id' }] }
        if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
        if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
        if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
        throw new Error(`Unexpected query: ${sql}`)
      },
      connect: async () => ({
        query: async (sql: string, values?: unknown[]) => {
          clientQueries.push(sql)
          if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
          if (values) clientValues.push(values)
          if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: '3' }] }
          if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: quote.feishu_record_id }], rowCount: 1 }
          if (action === 'transfer' && sql.includes('SELECT u.feishu_union_id, u.name')) return { rows: [{ feishu_union_id: 'on_quoter_b', name: '报价员乙' }] }
          if (sql.includes('RETURNING id')) return { rows: [{ id: 'projection-id' }] }
          return { rows: [], rowCount: 1 }
        },
        release: () => undefined,
      }),
    } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    const payload = action === 'return'
      ? { action, reason: '需补充成本' }
      : { action, reason: '转交报价员乙', targetUnionId: 'on_quoter_b' }
    const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().status, action === 'return' ? 'returned' : 'quote_review')
    assert.equal(clientQueries.some((sql) => sql.includes('INSERT INTO quote_comments')), true)
    const quoteUpdate = clientValues.find((values) => values[0] === 'quote-id' && values[2] && typeof values[2] === 'object')
    assert.equal((quoteUpdate?.[2] as { fields?: Record<string, unknown> } | undefined)?.fields?.业务状态, action === 'return' ? '退回业务' : '报价审核')
    if (action === 'return') {
      assert.equal((quoteUpdate?.[2] as { fields?: Record<string, unknown> } | undefined)?.fields?.退回标记, '退回业务')
    }
    const commentValues = clientValues.find((values) => values.includes(action))
    assert.equal(commentValues?.includes(action), true)
    assert.equal(clientQueries.filter((sql) => sql.includes('UPDATE quote_quoter_access')).length, 1)
    assert.equal(clientQueries.some((sql) => sql.includes('INSERT INTO quote_quoter_access')), action === 'transfer')
    const outboxValues = clientValues.find((values) => values.some((value) => typeof value === 'string' && value.startsWith('quote.status.changed:')))
    assert.equal(outboxValues?.at(-1), 'quote.status.changed:quote-id:4')
    assert.equal(clientQueries.some((sql) => sql.includes('feishu.notification.quote.status')), true)
    assert.equal(clientQueries.some((sql) => sql.includes("'feishu.notification.quote.status'")), true)
    assert.equal(clientQueries.at(-1), 'COMMIT')
    await app.close()
  }
})

test('quote workflow allows resubmitting a returned quote to a different quoter', async () => {
  for (const status of ['returned', 'business_confirmation'] as const) {
    const clientQueries: string[] = []
    const clientValues: unknown[][] = []
    const quote = {
      id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status,
      payload: { fields: { 业务员: [{ id: 'on_sales' }], 退回标记: '退回业务', 报价员: [{ id: 'on_quoter_a', name: '报价员甲' }] } },
      updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 2,
    }
    const pool = {
      query: async (sql: string) => {
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
        if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
        if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
        if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
        throw new Error(`Unexpected query: ${sql}`)
      },
      connect: async () => ({
        query: async (sql: string, values?: unknown[]) => {
          clientQueries.push(sql)
          if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
          if (values) clientValues.push(values)
          if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version }] }
          if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: quote.feishu_record_id }], rowCount: 1 }
          if (sql.includes('SELECT u.feishu_union_id, u.name')) return { rows: [{ feishu_union_id: 'on_quoter_b', name: '报价员乙' }] }
          if (sql.includes('RETURNING id')) return { rows: [{ id: 'projection-id' }] }
          return { rows: [], rowCount: 1 }
        },
        release: () => undefined,
      }),
    } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'submit_review', targetUnionId: 'on_quoter_b' } })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().status, 'quote_review')
    const quoteUpdate = clientValues.find((values) => values[0] === 'quote-id' && values[2] && typeof values[2] === 'object')
    const fields = (quoteUpdate?.[2] as { fields?: Record<string, unknown> } | undefined)?.fields
    assert.equal(fields?.退回标记, '退回业务')
    assert.deepEqual(fields?.报价员, [{ id: 'on_quoter_b', name: '报价员乙', id_type: 'union_id' }])
    assert.equal(clientQueries.at(-1), 'COMMIT')
    await app.close()
  }
})

test('quote workflow rejects transferring a quote to the current quoter', async () => {
  const clientQueries: string[] = []
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, acting_as_role: null, user_id: 'quoter-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [{
        id: 'quote-id', owner_id: null, feishu_record_id: 'rec_quote', status: 'quote_review',
        payload: { fields: { 报价员: [{ id: 'on_quoter' }] } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 2,
      }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: 'quote_review', payload: { fields: { 报价员: [{ id: 'on_quoter' }] } }, version: 2 }] }
        if (sql.includes('SELECT u.feishu_union_id, u.name')) return { rows: [{ feishu_union_id: 'on_quoter', name: '报价员' }] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'transfer', reason: '需要转派', targetUnionId: 'on_quoter' } })
  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.json(), { error: 'target_quoter_must_differ' })
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  await app.close()
})

test('quote workflow rejects actions from an incompatible quote status before opening a transaction', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [{
        id: 'quote-id', owner_id: null, feishu_record_id: 'rec_quote', status: 'returned',
        payload: { fields: {} }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 2,
      }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => { throw new Error('transaction_should_not_open') },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'approve' } })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'quote_status_transition_invalid' })
  await app.close()
})

test('quote workflow rolls back and returns a stable error when persistence fails', async () => {
  const clientQueries: string[] = []
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_quoter', name: '报价员', avatar_url: null, user_id: 'quoter-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [{
        id: 'quote-id', owner_id: null, feishu_record_id: 'rec_quote', status: 'quote_review',
        payload: { fields: { 报价员: [{ id: 'on_quoter' }] } }, updated_at: new Date(), created_at: new Date(), final_amount: '0', version: 2,
      }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql === 'BEGIN') return { rows: [] }
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: 'quote_review', payload: { fields: { 报价员: [{ id: 'on_quoter' }] } }, version: 2 }] }
        if (sql.includes('UPDATE quote_quoter_access')) throw new Error('database_connection_lost')
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'return', reason: '需补充成本' } })
  assert.equal(response.statusCode, 500)
  assert.deepEqual(response.json().error, 'quote_action_failed')
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  assert.equal(clientQueries.includes('COMMIT'), false)
  await app.close()
})

test('quote urgent quota returns the Beijing-day remaining count for the session union_id', async () => {
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('SELECT value FROM system_settings')) return { rows: [{ value: 2 }] }
      if (sql.includes('FROM quote_urgent_daily_usage')) {
        assert.equal(values?.[0], 'on_sales')
        return { rows: [{ used_count: '1', used_on: '2026-09-29' }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'GET', url: '/api/quote-urgent-quota', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { limit: 2, used: 1, remaining: 1, usedOn: '2026-09-29' })
  await app.close()
})

test('quote workflow lets a salesperson urgent a read-only quote_review record and enqueues after commit', async () => {
  const clientQueries: string[] = []
  const poolQueries: string[] = []
  const poolValues: unknown[][] = []
  const quote = {
    id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status: 'quote_review',
    payload: { fields: { 业务员: [{ id: 'on_sales', name: '业务员' }], 报价员: [{ id: 'on_quoter', name: '报价员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      poolQueries.push(sql)
      if (values) poolValues.push(values)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      if (sql.includes('FROM audit_logs')) return { rows: [{ id: 'audit-urgent' }] }
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'projection-id' }] }
      if (sql.includes('INSERT INTO jobs') || sql.includes('INSERT INTO notifications') || sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'projection-id' }], rowCount: 1 }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version, urgent_at: null }] }
        if (sql.includes('SELECT value FROM system_settings')) return { rows: [{ value: 2 }] }
        if (sql.includes('INSERT INTO quote_urgent_daily_usage')) return { rows: [{ used_count: '1' }] }
        if (sql.includes('RETURNING id')) return { rows: [{ id: 'projection-id' }] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session', PUBLIC_BASE_URL: 'https://example.test' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'urgent' } })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().ok, true)
  assert.equal(response.json().status, 'quote_review')
  assert.equal(response.json().saveRecordId, null)
  assert.equal(clientQueries[0], 'BEGIN')
  assert.equal(clientQueries.some((sql) => sql.includes('UPDATE quotes SET urgent_at = now()')), true)
  assert.equal(clientQueries.some((sql) => sql.includes("INSERT INTO audit_logs") && sql.includes("'quote.urgent'")), true)
  assert.equal(clientQueries.some((sql) => sql.includes('INSERT INTO quote_save_records')), false)
  assert.equal(clientQueries.some((sql) => sql.includes('UPDATE quotes SET status')), false)
  assert.equal(poolQueries.some((sql) => sql.includes('FROM production_orders') || sql.includes('FROM quote_quoter_access')), false)
  assert.equal(clientQueries.at(-1), 'COMMIT')
  assert.equal(poolQueries.some((sql) => sql.includes('INSERT INTO notifications')), true)
  assert.equal(poolValues.some((values) => values[1] === 'feishu.notification.quote.urgent'), true)
  await app.close()
})

test('quote workflow submit_review with urgent consumes quota and marks the review card urgent', async () => {
  const clientQueries: string[] = []
  const clientValues: unknown[][] = []
  const quote = {
    id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status: 'business_confirmation',
    payload: { fields: { 业务员: [{ id: 'on_sales', name: '业务员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string, values?: unknown[]) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (values) clientValues.push(values)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version, urgent_at: null }] }
        if (sql.includes('SELECT value FROM system_settings')) return { rows: [{ value: 2 }] }
        if (sql.includes('INSERT INTO quote_urgent_daily_usage')) return { rows: [{ used_count: '1' }] }
        if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: quote.feishu_record_id }], rowCount: 1 }
        if (sql.includes('SELECT u.feishu_union_id, u.name')) return { rows: [{ feishu_union_id: 'on_quoter', name: '报价员' }] }
        if (sql.includes('RETURNING id')) return { rows: [{ id: 'projection-id' }] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session', PUBLIC_BASE_URL: 'https://example.test' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'submit_review', targetUnionId: 'on_quoter', urgent: true } })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().status, 'quote_review')
  const quoteUpdate = clientValues.find((values) => values[0] === 'quote-id' && values[1] === 'quote_review')
  assert.equal(quoteUpdate?.[3], 'set')
  assert.equal(clientQueries.some((sql) => sql.includes('INSERT INTO quote_urgent_daily_usage')), true)
  assert.equal(clientValues.some((values) => values[1] === '报价待审核（加急）'), true)
  const submitJob = clientValues.find((values) => values[1] === 'feishu.notification.quote.submit_review')
  assert.equal((submitJob?.[0] as { urgent?: boolean } | undefined)?.urgent, true)
  assert.equal(clientQueries.at(-1), 'COMMIT')
  await app.close()
})

test('quote workflow returns quote_urgent_daily_limit when the daily quota is exhausted', async () => {
  const clientQueries: string[] = []
  const quote = {
    id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status: 'quote_review',
    payload: { fields: { 业务员: [{ id: 'on_sales', name: '业务员' }], 报价员: [{ id: 'on_quoter', name: '报价员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version, urgent_at: null }] }
        if (sql.includes('SELECT value FROM system_settings')) return { rows: [{ value: 2 }] }
        if (sql.includes('INSERT INTO quote_urgent_daily_usage')) return { rows: [] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'urgent' } })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'quote_urgent_daily_limit' })
  assert.equal(clientQueries[0], 'BEGIN')
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  assert.equal(clientQueries.includes('COMMIT'), false)
  assert.equal(clientQueries.some((sql) => sql.includes('UPDATE quotes SET urgent_at')), false)
  await app.close()
})

test('quote workflow rejects urgent when the configured daily limit is zero', async () => {
  const clientQueries: string[] = []
  const quote = {
    id: 'quote-id', owner_id: 'sales-id', feishu_record_id: 'rec_quote', status: 'quote_review',
    payload: { fields: { 业务员: [{ id: 'on_sales', name: '业务员' }] } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 3,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        clientQueries.push(sql)
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ status: quote.status, payload: quote.payload, version: quote.version, urgent_at: null }] }
        if (sql.includes('SELECT value FROM system_settings')) return { rows: [{ value: 0 }] }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/quote-id/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'urgent' } })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json(), { error: 'quote_urgent_daily_limit' })
  assert.equal(clientQueries.some((sql) => sql.includes('INSERT INTO quote_urgent_daily_usage')), false)
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  await app.close()
})
