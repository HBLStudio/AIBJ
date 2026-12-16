import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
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

async function openStream(options: {
  unionId?: string; scope?: string; role?: 'super_admin' | 'sales' | 'workspace_reader' | 'quoter'
  initialTest?: boolean; initialVisible?: boolean; beforeReady?: boolean
  snapshotGate?: Promise<void>; snapshotFails?: boolean
} = {}) {
  const unionId = options.unionId ?? 'test-union'
  let mode: SessionMode = 'active'
  let duringQuoteRead: (() => void) | undefined
  let testQuote = options.initialTest ?? false
  let visible = options.initialVisible ?? true
  let deleted = false
  let snapshotReads = 0
  let preRecognitionReads = 0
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
      if (sql.includes('FROM personnel_workspace_scopes')) return { rows: mode === 'role-revoked' ? [] : [{ role_code: 'workspace_reader', workspace: 'quotation' }] }
      if (sql.includes('FROM role_assignments') || sql.includes('FROM permission_policies p')) {
        return { rows: mode === 'role-revoked' ? [] : [{ code: options.role ?? 'super_admin', role_code: 'sales', workspace: 'quotation' }] }
      }
      if (sql.includes('SELECT q.id, q.feishu_record_id')) {
        snapshotReads += 1
        const rows = visible && testQuote === (options.scope === 'test')
          ? [{ id: '11111111-1111-1111-1111-111111111111', feishu_record_id: 'rec-test' }] : []
        await options.snapshotGate
        if (options.snapshotFails) throw new Error('synthetic_snapshot_failure')
        return { rows }
      }
      if (sql.includes('FROM quotes q')) {
        quoteReadCount += 1
        activeQuoteReads += 1
        maxActiveQuoteReads = Math.max(maxActiveQuoteReads, activeQuoteReads)
        try {
          duringQuoteRead?.()
          await quoteReadGate
          return { rows: [{ id: '11111111-1111-1111-1111-111111111111', owner_id: visible ? 'test-user' : 'other-user', feishu_record_id: 'rec-test', status: 'business_confirmation', deleted_at: deleted ? new Date() : null, payload: { ...(testQuote ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}), fields: { 客户名称: '受限客户' } }, created_at: new Date(), updated_at: new Date() }] }
        } finally {
          activeQuoteReads -= 1
        }
      }
      if (sql.includes('quote_calculations')) return { rows: [{}] }
      if (sql.includes('FROM quote_pre_recognition_jobs')) {
        preRecognitionReads += 1
        return { rows: [{ id: 'job-test', client_product_id: 'product-test', status: 'completed', output_result: '受限结果', last_error: null }] }
      }
      throw new Error('unexpected_database_query')
    },
  } as unknown as Pool
  const app = Fastify()
  const connections = new Set<{ end: () => void }>()
  Object.assign(app, { __aibjSseConnections: connections })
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
  if (!options.beforeReady) assert.match(new TextDecoder().decode((await read()).value), /event: ready/)
  return {
    setMode: (next: SessionMode) => { mode = next },
    markTestQuote: (value = true) => { testQuote = value },
    setVisible: (value: boolean) => { visible = value },
    deleteQuote: () => { deleted = true },
    snapshotReads: () => snapshotReads,
    preRecognitionReads: () => preRecognitionReads,
    connectionCount: () => connections.size,
    drain: () => { for (const connection of connections) connection.end() },
    disconnect: async () => {
      controller.abort()
      await reader.cancel().catch(() => undefined)
      for (let attempt = 0; attempt < 100 && connections.size; attempt += 1) await new Promise<void>(resolve => setImmediate(resolve))
      assert.equal(connections.size, 0)
    },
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
    emit: (kind: 'quote' | 'roster' | 'pre-recognition', action = 'updated', localOnly = false) => {
      client.emit('notification', kind === 'pre-recognition'
        ? { channel: 'aibj_pre_recognition', payload: JSON.stringify({ jobId: 'job-test', clientProductId: 'product-test', salespersonUnionId: unionId, status: 'completed' }) }
        : { channel: 'aibj_quote_updated', payload: JSON.stringify({ recordId: localOnly ? '' : 'rec-test', ...(localOnly ? { localId: '11111111-1111-1111-1111-111111111111' } : {}), action: kind === 'roster' ? 'supplier_roster_changed' : action }) })
    },
    read,
    readThrough: async (eventName: string) => {
      let text = ''
      while (!text.includes(`event: ${eventName}\n`)) {
        const chunk = await read()
        assert.equal(chunk.done, false, `SSE closed before ${eventName}`)
        text += new TextDecoder().decode(chunk.value)
      }
      return text
    },
    close: async () => {
      controller.abort()
      await reader.cancel().catch(() => undefined)
      await stopQuotes()
      await stopPreRecognition()
      await app.close()
    },
  }
}

async function checkEarlyDisconnect(stage: 'session' | 'scope') {
  const app = Fastify()
  const connections = new Set<{ end: () => void }>()
  Object.assign(app, { __aibjSseConnections: connections })
  await app.register(cookie)
  const controller = new AbortController()
  let disconnected: Promise<unknown>
  app.addHook('onRequest', async (_request, reply) => { disconnected = once(reply.raw, 'close') })
  let finishRequest!: () => void
  const finished = new Promise<void>(resolve => { finishRequest = resolve })
  app.addHook('onRoute', options => {
    if (options.method !== 'GET' || options.url !== '/api/quotes/events') return
    const handle = options.handler
    options.handler = async function (request, reply) {
      try { return await handle.call(this, request, reply) }
      finally { finishRequest() }
    }
  })
  let scopeReads = 0
  let snapshotReads = 0
  const pool = {
    query: async (sql: string) => {
      const session = sql.includes('FROM auth_sessions')
      if (!session) scopeReads += 1
      if (!controller.signal.aborted && session === (stage === 'session')) {
        controller.abort()
        await disconnected
      }
      if (session) return { rows: [{ union_id: 'test-union', user_id: 'test-user', name: '测试', acting_as_role: null }] }
      if (sql.includes('FROM personnel_workspace_scopes')) return { rows: [{ role_code: 'workspace_reader', workspace: 'quotation' }] }
      if (sql.includes('FROM role_assignments') || sql.includes('FROM permission_policies p')) {
        return { rows: [{ code: 'super_admin', role_code: 'sales', workspace: 'quotation' }] }
      }
      snapshotReads += 1
      return { rows: [] }
    },
  } as unknown as Pool
  await registerQuoteEventRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'sse_test' }), pool)
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  try {
    await assert.rejects(fetch(`${address}/api/quotes/events`, {
      headers: { cookie: 'sse_test=synthetic-session' }, signal: controller.signal,
    }), { name: 'AbortError' })
    await finished
    assert.equal(scopeReads > 0, stage === 'scope')
    assert.equal(snapshotReads, 0)
    assert.equal(connections.size, 0)
  } finally {
    for (const connection of connections) connection.end()
    await app.close()
  }
}

for (const stage of ['session', 'scope'] as const) {
  test(`a client lost during ${stage} lookup cannot register a late event stream`, { timeout: 5_000 }, () => checkEarlyDisconnect(stage))
}

test('draining immediately releases an open stream without waiting for a socket event', async context => {
  const stream = await openStream()
  context.after(() => stream.close())
  assert.equal(stream.connectionCount(), 1)
  stream.drain()
  assert.equal(stream.connectionCount(), 0)
  assert.equal((await stream.read()).done, true)
})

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

for (const scope of ['', 'test']) {
  test(`owner ${scope || 'regular'} SSE invalidates a row that moved out of its known range only once`, async t => {
    const stream = await openStream({ unionId: TEST_RECORD_OWNER_UNION_ID, scope, initialTest: scope === 'test' })
    t.after(() => stream.close())
    stream.markTestQuote(scope !== 'test')
    stream.emit('quote')
    assert.equal(await stream.readThrough('quote.scope_changed'), 'event: quote.scope_changed\ndata: {}\n\n')
    stream.emit('quote', 'updated', true)
    stream.emit('roster')
    assert.equal(await stream.readThrough('supplier_roster.updated'), 'event: supplier_roster.updated\ndata: {}\n\n')
  })
}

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
  test(`owner ${scope || 'regular'} SSE ignores an unrelated opposite-range update`, async t => {
    const stream = await openStream({ unionId: TEST_RECORD_OWNER_UNION_ID, scope, initialTest: !scope })
    t.after(() => stream.close())
    stream.emit('quote')
    stream.emit('roster')
    const chunk = await stream.readThrough('supplier_roster.updated')
    assert.doesNotMatch(chunk, /quote\.scope_changed|quote\.updated/)
    assert.doesNotMatch(chunk, /rec-test|11111111|受限客户|recordScope/)
  })
}

for (const role of ['super_admin', 'workspace_reader', 'sales', 'quoter'] as const) {
  test(`${role} SSE ignores never-visible test records`, async t => {
    const stream = await openStream({ role, initialTest: true })
    t.after(() => stream.close())
    stream.emit('quote')
    stream.emit('roster')
    assert.equal(await stream.readThrough('supplier_roster.updated'), 'event: supplier_roster.updated\ndata: {}\n\n')
  })
}

test('sales SSE ignores unrelated ordinary quotes in the same record range', async t => {
  const stream = await openStream({ role: 'sales', initialVisible: false })
  t.after(() => stream.close())
  stream.emit('quote')
  stream.emit('roster')
  assert.equal(await stream.readThrough('supplier_roster.updated'), 'event: supplier_roster.updated\ndata: {}\n\n')
})

test('sales SSE invalidates a known row once across both aliases after reassignment', async t => {
  const stream = await openStream({ role: 'sales' })
  t.after(() => stream.close())
  stream.setVisible(false)
  stream.emit('quote')
  assert.equal(await stream.readThrough('quote.scope_changed'), 'event: quote.scope_changed\ndata: {}\n\n')
  stream.emit('quote', 'updated', true)
  stream.emit('roster')
  assert.equal(await stream.readThrough('supplier_roster.updated'), 'event: supplier_roster.updated\ndata: {}\n\n')
})

test('a newly visible row is remembered and deletion retains its authorized event', async t => {
  const stream = await openStream({ role: 'sales', initialVisible: false })
  t.after(() => stream.close())
  stream.setVisible(true)
  stream.emit('quote', 'updated', true)
  assert.match(await stream.readThrough('quote.updated'), /受限客户/)
  stream.deleteQuote()
  stream.emit('quote')
  const deletion = await stream.readThrough('quote.updated')
  assert.match(deletion, /"action":"deleted"/)
  assert.doesNotMatch(deletion, /受限客户/)
  stream.setVisible(false)
  stream.emit('quote', 'updated', true)
  stream.emit('roster')
  assert.equal(await stream.readThrough('supplier_roster.updated'), 'event: supplier_roster.updated\ndata: {}\n\n')
})

test('SSE remembers rows that enter the scope after initialization', async t => {
  const stream = await openStream({ role: 'sales', initialVisible: false })
  t.after(() => stream.close())
  stream.setVisible(true)
  stream.emit('quote')
  await stream.readThrough('quote.updated')
  stream.setVisible(false)
  stream.emit('quote', 'updated', true)
  assert.equal(await stream.readThrough('quote.scope_changed'), 'event: quote.scope_changed\ndata: {}\n\n')
})

test('SSE closing during an event read clears queued work and connection state', async () => {
  const stream = await openStream()
  let releaseRead!: () => void
  stream.setQuoteReadGate(new Promise<void>(resolve => { releaseRead = resolve }))
  try {
    stream.emit('quote')
    await stream.waitForQuoteReads(1)
    stream.emit('quote', 'updated', true)
    await stream.disconnect()
    releaseRead()
    for (let attempt = 0; attempt < 100 && stream.quoteReadStats().active; attempt += 1) await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(stream.quoteReadStats().active, 0)
    assert.equal(stream.quoteReadStats().count, 1)
  } finally {
    releaseRead()
    await stream.close()
  }
})

test('SSE subscribes before snapshot completion and defers reads and ready', async () => {
  let releaseSnapshot!: () => void
  const stream = await openStream({ beforeReady: true, snapshotGate: new Promise<void>(resolve => { releaseSnapshot = resolve }) })
  try {
    assert.equal(stream.snapshotReads(), 1)
    stream.markTestQuote()
    stream.emit('quote')
    stream.emit('quote', 'latest')
    stream.emit('pre-recognition')
    assert.equal(stream.quoteReadStats().count, 0)
    releaseSnapshot()
    let text = await stream.readThrough('quote.scope_changed')
    if (!text.includes('event: pre_recognition.updated')) text += await stream.readThrough('pre_recognition.updated')
    assert.match(text, /^event: ready\ndata: \{"ok":true\}/)
    assert.doesNotMatch(text, /rec-test|11111111|受限客户/)
    assert.equal(stream.quoteReadStats().maxActive, 1)
    stream.emit('roster')
    assert.equal(await stream.readThrough('supplier_roster.updated'), 'event: supplier_roster.updated\ndata: {}\n\n')
  } finally {
    releaseSnapshot()
    await stream.close()
  }
})

for (const mode of ['snapshot-failed', 'expired', 'role-revoked', 'identity-changed', 'database-down', 'disconnected'] as const) {
  test(`SSE discards initialization queues and sends no ready when ${mode}`, async () => {
    let releaseSnapshot!: () => void
    const stream = await openStream({
      beforeReady: true, snapshotFails: mode === 'snapshot-failed',
      snapshotGate: new Promise<void>(resolve => { releaseSnapshot = resolve }),
    })
    try {
      assert.equal(stream.connectionCount(), 1)
      stream.emit('quote')
      stream.emit('pre-recognition')
      stream.emit('roster')
      if (mode === 'disconnected') await stream.disconnect()
      else if (mode !== 'snapshot-failed') stream.setMode(mode)
      releaseSnapshot()
      if (mode !== 'disconnected') assert.equal((await stream.read()).done, true)
      await stream.disconnect()
      stream.emit('quote')
      assert.equal(stream.quoteReadStats().count, 0)
      assert.equal(stream.preRecognitionReads(), 0)
    } finally {
      releaseSnapshot()
      await stream.close()
    }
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
