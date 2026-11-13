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
        duringQuoteRead?.()
        return { rows: [{ id: '11111111-1111-1111-1111-111111111111', feishu_record_id: 'rec-test', status: 'business_confirmation', payload: { ...(testQuote ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}), fields: { 客户名称: '受限客户' } }, created_at: new Date(), updated_at: new Date() }] }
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
    emit: (kind: 'quote' | 'roster' | 'pre-recognition') => {
      client.emit('notification', kind === 'pre-recognition'
        ? { channel: 'aibj_pre_recognition', payload: JSON.stringify({ jobId: 'job-test', clientProductId: 'product-test', salespersonUnionId: unionId, status: 'completed' }) }
        : { channel: 'aibj_quote_updated', payload: JSON.stringify({ recordId: 'rec-test', action: kind === 'roster' ? 'supplier_roster_changed' : 'updated' }) })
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
