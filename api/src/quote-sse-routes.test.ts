import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerQuoteEventRoutes } from './quote-sse-routes.js'
import { listenForQuoteEvents } from './quote-events.js'
import { listenForPreRecognitionEvents } from './pre-recognition-events.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

type SessionMode = 'active' | 'expired' | 'role-revoked' | 'identity-changed' | 'database-down'

async function openStream(options: { unionId?: string; scope?: string } = {}) {
  const unionId = options.unionId ?? 'test-union'
  let mode: SessionMode = 'active'
  let duringQuoteRead: (() => void) | undefined
  let testQuote = false
  let quoteReadCount = 0
  let activeQuoteReads = 0
  let maxActiveQuoteReads = 0
  let quoteReadGate: Promise<void> | undefined
  const client = Object.assign(new EventEmitter(), { query: async () => ({ rows: [] }), release: () => undefined })
  const pool = {
    connect: async () => client,
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) {
        if (mode === 'database-down') throw new Error('synthetic_database_outage')
        return { rows: mode === 'expired' ? [] : [{ union_id: unionId, user_id: 'test-user', name: '测试', acting_as_role: mode === 'identity-changed' ? 'sales' : null }] }
      }
      if (sql.includes('FROM role_assignments') || sql.includes('FROM permission_policies p')) {
        return { rows: mode === 'role-revoked' ? [] : [{ code: 'super_admin', role_code: 'sales' }] }
      }
      if (sql.includes('FROM quotes q')) {
        quoteReadCount += 1
        activeQuoteReads += 1
        maxActiveQuoteReads = Math.max(maxActiveQuoteReads, activeQuoteReads)
        try {
          duringQuoteRead?.()
          await quoteReadGate
          return { rows: [{ id: '11111111-1111-1111-1111-111111111111', feishu_record_id: 'rec-test', status: 'business_confirmation', payload: { ...(testQuote ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}), fields: { 客户名称: '受限客户' } }, created_at: new Date(), updated_at: new Date() }] }
        } finally {
          activeQuoteReads -= 1
        }
      }
      if (sql.includes('quote_calculations')) return { rows: [{}] }
      if (sql.includes('FROM quote_pre_recognition_jobs')) return { rows: [{ id: 'job-test', client_product_id: 'product-test', status: 'completed', output_result: '受限结果', last_error: null }] }
      throw new Error('unexpected_database_query')
    },
  } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerQuoteEventRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'sse_test' }), pool)
  const stopQuotes = await listenForQuoteEvents(pool, (error) => { throw error })
  const stopPreRecognition = await listenForPreRecognitionEvents(pool, (error) => { throw error })
  const controller = new AbortController()
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const response = await fetch(`${address}/api/quotes/events${options.scope ? `?scope=${options.scope}` : ''}`, { headers: { cookie: 'sse_test=synthetic-session' }, signal: controller.signal })
  assert.equal(response.status, 200)
  const reader = response.body!.getReader()
  const read = async () => {
    let timer: NodeJS.Timeout | undefined
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('SSE did not deliver or close within 2 seconds')), 2_000) }),
      ])
    } finally { clearTimeout(timer) }
  }
  assert.match(new TextDecoder().decode((await read()).value), /event: ready/)
  return {
    setMode: (next: SessionMode) => { mode = next },
    markTestQuote: () => { testQuote = true },
    duringQuoteRead: (callback: () => void) => { duringQuoteRead = callback },
    setQuoteReadGate: (gate: Promise<void> | undefined) => { quoteReadGate = gate },
    quoteReadStats: () => ({ count: quoteReadCount, active: activeQuoteReads, maxActive: maxActiveQuoteReads }),
    waitForQuoteReads: async (count: number) => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (quoteReadCount >= count) return
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
      throw new Error(`expected ${count} quote reads, saw ${quoteReadCount}`)
    },
    emit: (kind: 'quote' | 'roster' | 'pre-recognition', action = 'updated') => {
      client.emit('notification', kind === 'pre-recognition'
        ? { channel: 'aibj_pre_recognition', payload: JSON.stringify({ jobId: 'job-test', clientProductId: 'product-test', salespersonUnionId: unionId, status: 'completed' }) }
        : { channel: 'aibj_quote_updated', payload: JSON.stringify({ recordId: 'rec-test', action: kind === 'roster' ? 'supplier_roster_changed' : action }) })
    },
    read,
    close: async () => {
      controller.abort()
      await reader.cancel().catch(() => undefined)
      await stopQuotes()
      await stopPreRecognition()
      await app.close()
    },
  }
}

for (const mode of ['expired', 'role-revoked', 'identity-changed', 'database-down'] as const) {
  test(`SSE closes before the next roster event when ${mode}`, async (t) => {
    const stream = await openStream()
    t.after(() => stream.close())
    stream.setMode(mode)
    stream.emit('roster')
    assert.equal((await stream.read()).done, true, 'revoked subscribers must receive no event')
  })
}

for (const kind of ['quote', 'pre-recognition'] as const) {
  test(`SSE does not emit ${kind} payload after session expiry`, async (t) => {
    const stream = await openStream()
    t.after(() => stream.close())
    stream.setMode('expired')
    stream.emit(kind)
    assert.equal((await stream.read()).done, true)
  })
}

test('SSE revalidates after asynchronous quote loading', async (t) => {
  const stream = await openStream()
  t.after(() => stream.close())
  stream.duringQuoteRead(() => stream.setMode('expired'))
  stream.emit('quote')
  assert.equal((await stream.read()).done, true)
})

test('SSE coalesces repeated quote updates while one read is in flight', async () => {
  const stream = await openStream()
  let releaseRead!: () => void
  stream.setQuoteReadGate(new Promise<void>((resolve) => { releaseRead = resolve }))
  try {
    stream.emit('quote', 'first')
    await stream.waitForQuoteReads(1)
    stream.emit('quote', 'middle')
    stream.emit('quote', 'latest')
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(stream.quoteReadStats().maxActive, 1)

    releaseRead()
    let updates = ''
    for (let attempt = 0; attempt < 2 && !updates.includes('"action":"latest"'); attempt += 1) {
      updates += new TextDecoder().decode((await stream.read()).value)
    }
    assert.match(updates, /"action":"first"/)
    assert.match(updates, /"action":"latest"/)
  } finally {
    releaseRead()
    await stream.close()
  }
})

test('SSE shares a bounded database read limit across connections', async () => {
  const client = Object.assign(new EventEmitter(), {
    query: async () => ({ rows: [] }),
    release: () => undefined,
  })
  let activeQuoteReads = 0
  let maxActiveQuoteReads = 0
  let quoteReadCount = 0
  let releaseReads!: () => void
  const readsReleased = new Promise<void>((resolve) => { releaseReads = resolve })
  const pool = {
    connect: async () => client,
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'test-union', user_id: 'test-user', name: '测试', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments') || sql.includes('FROM permission_policies p')) return { rows: [{ code: 'super_admin', role_code: 'super_admin' }] }
      if (sql.includes('FROM quotes q')) {
        quoteReadCount += 1
        activeQuoteReads += 1
        maxActiveQuoteReads = Math.max(maxActiveQuoteReads, activeQuoteReads)
        try {
          await readsReleased
          return { rows: [{ id: '11111111-1111-1111-1111-111111111111', feishu_record_id: 'rec-test', status: 'business_confirmation', payload: { fields: { 客户名称: '受限客户' } }, created_at: new Date(), updated_at: new Date() }] }
        } finally {
          activeQuoteReads -= 1
        }
      }
      if (sql.includes('quote_calculations')) return { rows: [{}] }
      throw new Error(`unexpected_database_query: ${sql}`)
    },
  } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerQuoteEventRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'sse_test', DB_POOL_MAX: '4' }), pool)
  const stop = await listenForQuoteEvents(pool, (error) => { throw error })
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const controllers = Array.from({ length: 3 }, () => new AbortController())
  const readers: Array<ReadableStreamDefaultReader<Uint8Array>> = []
  try {
    const responses = await Promise.all(controllers.map((controller) => fetch(`${address}/api/quotes/events`, {
      headers: { cookie: 'sse_test=synthetic-session' },
      signal: controller.signal,
    })))
    for (const response of responses) {
      assert.equal(response.status, 200)
      const reader = response.body!.getReader()
      readers.push(reader)
      assert.match(new TextDecoder().decode((await reader.read()).value), /event: ready/)
    }
    client.emit('notification', { channel: 'aibj_quote_updated', payload: JSON.stringify({ recordId: 'rec-test', action: 'updated' }) })
    for (let attempt = 0; attempt < 100 && quoteReadCount < 2; attempt += 1) await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(quoteReadCount, 2)
    assert.equal(maxActiveQuoteReads, 2)
  } finally {
    releaseReads()
    for (const controller of controllers) controller.abort()
    await Promise.all(readers.map((reader) => reader.cancel().catch(() => undefined)))
    await stop()
    await app.close()
  }
})

test('SSE retains quote, roster and pre-recognition updates for an active subscriber', async (t) => {
  const stream = await openStream()
  t.after(() => stream.close())
  for (const [kind, eventName] of [['quote', 'quote.updated'], ['roster', 'supplier_roster.updated'], ['pre-recognition', 'pre_recognition.updated']] as const) {
    stream.emit(kind)
    const chunk = await stream.read()
    assert.equal(chunk.done, false)
    assert.ok(new TextDecoder().decode(chunk.value).includes(`event: ${eventName}`))
  }
})

test('SSE invalidates a newly hidden quote without publishing its id or contents', async (t) => {
  const stream = await openStream()
  t.after(() => stream.close())
  stream.markTestQuote()
  stream.emit('quote')
  const chunk = new TextDecoder().decode((await stream.read()).value)
  assert.match(chunk, /event: quote\.scope_changed/)
  assert.match(chunk, /data: \{\}/)
  assert.doesNotMatch(chunk, /rec-test|11111111|受限客户/)
})

test('owner test SSE handshake actually selects test records and publishes their authoritative scope', async t => {
  const stream = await openStream({ unionId: TEST_RECORD_OWNER_UNION_ID, scope: 'test' })
  t.after(() => stream.close())
  stream.markTestQuote()
  stream.emit('quote')
  const chunk = new TextDecoder().decode((await stream.read()).value)
  assert.match(chunk, /event: quote\.updated/)
  assert.match(chunk, /"recordScope":"test"/)
  assert.match(chunk, /"localId":"11111111-1111-1111-1111-111111111111"/)
})

for (const scope of ['', 'test']) {
  test(`owner ${scope || 'regular'} SSE invalidates the opposite range without identifying a record`, async t => {
    const stream = await openStream({ unionId: TEST_RECORD_OWNER_UNION_ID, scope })
    t.after(() => stream.close())
    if (!scope) stream.markTestQuote()
    stream.emit('quote')
    const chunk = new TextDecoder().decode((await stream.read()).value)
    assert.match(chunk, /event: quote\.scope_changed\ndata: \{\}/)
    assert.doesNotMatch(chunk, /rec-test|11111111|受限客户|recordScope/)
  })
}

test('SSE rejects forbidden and malformed ranges before opening the stream', async t => {
  const app = Fastify()
  await app.register(cookie)
  t.after(() => app.close())
  const pool = {
    query: async () => ({ rows: [{ union_id: 'on_other_admin', user_id: 'test-user', name: '测试', acting_as_role: null }] }),
  } as unknown as Pool
  await registerQuoteEventRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'sse_test' }), pool)
  for (const [scope, status, error] of [
    ['test', 403, 'test_record_scope_forbidden'],
    ['all', 400, 'invalid_test_record_scope'],
  ] as const) {
    const response = await app.inject({ url: `/api/quotes/events?scope=${scope}`, headers: { cookie: 'sse_test=s' } })
    assert.equal(response.statusCode, status)
    assert.deepEqual(response.json(), { error })
    assert.equal(response.headers['content-type']?.includes('text/event-stream'), false)
  }
})
