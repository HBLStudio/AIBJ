import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { fetchFeishuResponse } from '../../shared/feishu-request.js'
import { parseFeishuJson } from './feishu-json.js'
import { readResponseBufferWithLimit } from './response-body.js'

async function streamingServer(declaredSize?: number) {
  let closed = false
  const timers = new Set<ReturnType<typeof setInterval>>()
  const server = createServer((_request, response) => {
    response.writeHead(200, {
      'content-type': 'application/json',
      ...(declaredSize == null ? {} : { 'content-length': String(declaredSize) }),
    })
    response.write(Buffer.alloc(1024, 32))
    const timer = setInterval(() => response.write(Buffer.alloc(1024, 32)), 5)
    timers.add(timer)
    response.once('close', () => {
      closed = true
      clearInterval(timer)
      timers.delete(timer)
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return {
    url: `http://127.0.0.1:${address.port}`,
    async assertCancelled() {
      // Observe the actual server response closing, not a mocked cancel method.
      for (let i = 0; i < 100 && !closed; i++) await delay(5)
      assert.equal(closed, true, 'failed body consumption must close the live HTTP response')
    },
    async close() {
      for (const timer of timers) clearInterval(timer)
      await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    },
  }
}

test('declared oversized bodies are cancelled before the bounded reader rejects', async () => {
  const server = await streamingServer(9_000_000)
  try {
    const response = await fetch(server.url)
    await assert.rejects(readResponseBufferWithLimit(response, 8 * 1024 * 1024), /response_body_too_large/)
    await server.assertCancelled()
  } finally { await server.close() }
})

test('Feishu oversized response errors preserve their code and close the real HTTP connection', async () => {
  const server = await streamingServer(9_000_000)
  try {
    await assert.rejects(fetchFeishuResponse(server.url, {}, 2000, parseFeishuJson), /feishu_response_too_large/)
    await server.assertCancelled()
  } finally { await server.close() }
})

test('a consumer exception aborts a real unfinished response without replacing the original error', async () => {
  const server = await streamingServer()
  const original = new Error('synthetic_consumer_failure')
  try {
    await assert.rejects(fetchFeishuResponse(server.url, {}, 2000, async response => {
      assert.equal(response.status, 200)
      throw original
    }), error => error === original)
    await server.assertCancelled()
  } finally { await server.close() }
})

test('a chunked body crossing its limit also closes the live HTTP response', async () => {
  const server = await streamingServer()
  try {
    await assert.rejects(fetchFeishuResponse(server.url, {}, 2000,
      response => readResponseBufferWithLimit(response, 1024)), /response_body_too_large/)
    await server.assertCancelled()
  } finally { await server.close() }
})
