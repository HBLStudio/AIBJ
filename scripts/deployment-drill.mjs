/* global Buffer, URL, console, process, setTimeout, clearTimeout */

import assert from 'node:assert/strict'
import http from 'node:http'
import { pathToFileURL } from 'node:url'

function jsonResponse(response, statusCode, body) {
  const payload = JSON.stringify(body)
  response.writeHead(statusCode, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  })
  response.end(payload)
}

function request(url, { method = 'GET', body = '', timeoutMs = 2000 } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const req = http.request(target, {
      method,
      timeout: timeoutMs,
      headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : undefined,
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let parsed = null
        try { parsed = text ? JSON.parse(text) : null } catch { parsed = null }
        resolve({ statusCode: response.statusCode ?? 0, body: parsed })
      })
    })
    req.on('timeout', () => req.destroy(new Error(`request timed out: ${url}`)))
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return server.address().port
}

function close(server) {
  return new Promise((resolve) => {
    if (!server.listening) return resolve()
    server.close(() => resolve())
  })
}

function subscribeWithReconnect(url, timeoutMs = 5_000) {
  let requestMessage = null
  let stopped = false
  let reconnectQueued = false
  let resolveFirstEvent
  let rejectFirstEvent
  let resolveRecovered
  let rejectRecovered
  const firstEvent = new Promise((resolve, reject) => { resolveFirstEvent = resolve; rejectFirstEvent = reject })
  const recovered = new Promise((resolve, reject) => { resolveRecovered = resolve; rejectRecovered = reject })
  const timer = setTimeout(() => fail(new Error('SSE reconnect timed out')), timeoutMs)
  const seenReleases = []

  const stop = () => {
    stopped = true
    clearTimeout(timer)
    requestMessage?.destroy()
  }
  const fail = (error) => {
    if (stopped) return
    stop()
    rejectFirstEvent(error)
    rejectRecovered(error)
  }
  const reconnect = () => {
    if (stopped || reconnectQueued || seenReleases.length >= 2) return
    reconnectQueued = true
    setTimeout(() => {
      reconnectQueued = false
      connect()
    }, 1_000)
  }
  const connect = () => {
    if (stopped) return
    const target = new URL(url)
    requestMessage = http.get(target, (response) => {
      if (response.statusCode !== 200) {
        response.resume()
        response.once('end', reconnect)
        return
      }
      let buffered = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        buffered += chunk
        let separator
        while ((separator = buffered.indexOf('\n\n')) >= 0) {
          const event = buffered.slice(0, separator)
          buffered = buffered.slice(separator + 2)
          const data = event.split('\n').find((line) => line.startsWith('data: '))?.slice(6)
          if (!data) continue
          try {
            const payload = JSON.parse(data)
            if (typeof payload.releaseId !== 'string') continue
            seenReleases.push(payload.releaseId)
            if (seenReleases.length === 1) resolveFirstEvent(payload.releaseId)
            if (seenReleases.length === 2) {
              clearTimeout(timer)
              resolveRecovered({ releaseId: payload.releaseId, elapsedMs: Date.now() - startedAt })
            }
          } catch {
            fail(new Error('SSE payload was not valid JSON'))
          }
        }
      })
      response.once('end', reconnect)
      response.once('aborted', reconnect)
    })
    requestMessage.once('error', reconnect)
  }
  const startedAt = Date.now()
  connect()
  return { firstEvent, recovered, stop }
}

async function startBackend(releaseId) {
  const state = { draining: false, active: 0, delayedReadStarted: null, sseConnections: new Set() }
  let resolveDelayedRead
  state.delayedReadStarted = new Promise((resolve) => { resolveDelayedRead = resolve })
  const server = http.createServer(async (requestMessage, response) => {
    const url = new URL(requestMessage.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/readyz') return jsonResponse(response, 200, { status: 'ok', releaseId })
    if (url.pathname === '/internal/drain' && requestMessage.method === 'POST') {
      state.draining = true
      for (const connection of state.sseConnections) connection.end()
      return jsonResponse(response, 200, { draining: true, releaseId })
    }
    if (!url.pathname.startsWith('/api/')) return jsonResponse(response, 404, { code: 'not_found' })
    if (state.draining) {
      response.setHeader('retry-after', '1')
      return jsonResponse(response, 503, { code: 'server_draining', releaseId })
    }
    if (url.pathname === '/api/quotes/events') {
      response.writeHead(200, {
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        'content-type': 'text/event-stream',
      })
      state.sseConnections.add(response)
      response.write(`event: quote.updated\ndata: ${JSON.stringify({ releaseId })}\n\n`)
      requestMessage.once('close', () => state.sseConnections.delete(response))
      return
    }
    state.active += 1
    try {
      if (url.pathname === '/api/read' && url.searchParams.has('delay')) {
        resolveDelayedRead()
        await new Promise((resolve) => setTimeout(resolve, 120))
      }
      return jsonResponse(response, 200, { releaseId, method: requestMessage.method })
    } finally {
      state.active -= 1
    }
  })
  const port = await listen(server)
  return {
    releaseId,
    state,
    port,
    url: `http://127.0.0.1:${port}`,
    restart() { state.draining = false },
    close: () => close(server),
  }
}

function proxyEventStream(requestMessage, response, backend) {
  const target = new URL(`${backend.url}${requestMessage.url ?? '/'}`)
  const upstream = http.request(target, { method: requestMessage.method }, (upstreamResponse) => {
    response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers)
    upstreamResponse.pipe(response)
  })
  upstream.once('error', (error) => {
    if (!response.headersSent) jsonResponse(response, 502, { code: 'proxy_backend_unavailable', message: error.message })
    else response.destroy(error)
  })
  response.once('close', () => upstream.destroy())
  requestMessage.pipe(upstream)
}

async function startProxy(backends) {
  let activeBackend = backends[0]
  const server = http.createServer(async (requestMessage, response) => {
    if ((requestMessage.url ?? '').startsWith('/api/quotes/events')) return proxyEventStream(requestMessage, response, activeBackend)
    const chunks = []
    requestMessage.on('data', (chunk) => chunks.push(chunk))
    await new Promise((resolve) => requestMessage.on('end', resolve))
    const body = Buffer.concat(chunks).toString('utf8')
    try {
      const result = await request(`${activeBackend.url}${requestMessage.url ?? '/'}`, {
        method: requestMessage.method,
        body,
      })
      response.writeHead(result.statusCode, { 'content-type': 'application/json' })
      response.end(JSON.stringify(result.body))
    } catch (error) {
      jsonResponse(response, 502, { code: 'proxy_backend_unavailable', message: error.message })
    }
  })
  const port = await listen(server)
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    setBackend(backend) { activeBackend = backend },
    close: () => close(server),
  }
}

export async function runDeploymentDrill() {
  const blue = await startBackend('drill-blue')
  const green = await startBackend('drill-green')
  const proxy = await startProxy([blue, green])
  try {
    let result = await request(`${proxy.url}/readyz`)
    assert.equal(result.statusCode, 200)
    assert.equal(result.body.releaseId, 'drill-blue')

    const inFlight = request(`${proxy.url}/api/read?delay=1`)
    await blue.state.delayedReadStarted
    const eventStream = subscribeWithReconnect(`${proxy.url}/api/quotes/events`)
    assert.equal(await eventStream.firstEvent, 'drill-blue')
    proxy.setBackend(green)
    result = await request(`${proxy.url}/readyz`)
    assert.equal(result.statusCode, 200)
    assert.equal(result.body.releaseId, 'drill-green')
    result = await request(`${blue.url}/internal/drain`, { method: 'POST', body: '{}' })
    assert.equal(result.statusCode, 200)
    const reconnectedEvent = await eventStream.recovered
    eventStream.stop()
    assert.equal(reconnectedEvent.releaseId, 'drill-green')
    assert.ok(reconnectedEvent.elapsedMs < 5_000)

    const continuousRead = await request(`${proxy.url}/api/read`)
    assert.equal(continuousRead.statusCode, 200)
    assert.equal(continuousRead.body.releaseId, 'drill-green')
    const oldWrite = await request(`${blue.url}/api/write`, { method: 'POST', body: '{}' })
    assert.equal(oldWrite.statusCode, 503)
    assert.equal(oldWrite.body.code, 'server_draining')
    const completedRead = await inFlight
    assert.equal(completedRead.statusCode, 200)
    assert.equal(completedRead.body.releaseId, 'drill-blue')

    blue.restart()
    result = await request(`${blue.url}/readyz`)
    assert.equal(result.statusCode, 200)
    proxy.setBackend(blue)
    result = await request(`${proxy.url}/readyz`)
    assert.equal(result.statusCode, 200)
    assert.equal(result.body.releaseId, 'drill-blue')
    const rollbackRead = await request(`${proxy.url}/api/read`)
    assert.equal(rollbackRead.statusCode, 200)
    assert.equal(rollbackRead.body.releaseId, 'drill-blue')
    return {
      cutover: 'drill-green',
      rollback: 'drill-blue',
      inFlightRelease: completedRead.body.releaseId,
      sseReconnectRelease: reconnectedEvent.releaseId,
    }
  } finally {
    await Promise.all([proxy.close(), blue.close(), green.close()])
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const summary = await runDeploymentDrill()
  console.info(JSON.stringify(summary))
}
