import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { subscribeQuoteEvents } from './quote-events.js'
import { subscribePreRecognitionEvents } from './pre-recognition-events.js'
import { listenForDatabaseChannels } from './database-event-listener.js'
import { setTimeout as delay } from 'node:timers/promises'

test('both event channels share one physical connection and release it before business queries', async () => {
  const module = await import('./quote-events.js')
  const start = (module as Record<string, unknown>).listenForWorkspaceEvents
  assert.equal(typeof start, 'function', 'API must multiplex LISTEN channels')
  let busy = false
  let connects = 0
  let releases = 0
  let querying = false
  const queries: string[] = []
  const client = Object.assign(new EventEmitter(), {
    query: async (sql: string) => {
      assert.equal(querying, false, 'listener setup must finish commands before the next query')
      querying = true
      queries.push(sql)
      await Promise.resolve()
      querying = false
    },
    release: () => { busy = false; releases++ },
  })
  const pool = Object.assign(new EventEmitter(), {
    options: { idleTimeoutMillis: 30_000, onConnect: undefined as undefined | ((client: unknown) => Promise<void>) },
    connect: async () => {
      assert.equal(busy, false, 'LISTEN cannot reserve the only business connection')
      busy = true
      if (++connects === 1) await pool.options.onConnect?.(client)
      return client
    },
  })
  const received: string[] = []
  const unsubscribeQuote = subscribeQuoteEvents(() => received.push('quote'))
  const unsubscribePre = subscribePreRecognitionEvents(() => received.push('pre'))
  const stop = await (start as (pool: unknown, onError: (error: Error) => void) => Promise<() => Promise<void>>)(pool, error => { throw error })
  assert.equal(releases, 1)
  assert.deepEqual(queries, ['LISTEN aibj_quote_updated', 'LISTEN aibj_pre_recognition'])
  client.emit('notification', { channel: 'aibj_quote_updated', payload: '{"localId":"local","action":"updated"}' })
  client.emit('notification', { channel: 'aibj_pre_recognition', payload: '{"jobId":"job","clientProductId":"product","salespersonUnionId":"on_user","status":"completed"}' })
  assert.deepEqual(received, ['quote', 'pre'])
  const borrowed = await pool.connect()
  borrowed.release()
  await stop()
  assert.equal(client.listenerCount('notification'), 0)
  assert.equal(pool.listenerCount('connect'), 0)
  assert.equal(pool.listenerCount('remove'), 0)
  assert.equal(pool.options.idleTimeoutMillis, 30_000)
  assert.ok(queries.includes('UNLISTEN aibj_quote_updated'))
  assert.ok(queries.includes('UNLISTEN aibj_pre_recognition'))
  unsubscribeQuote()
  unsubscribePre()
})

test('initial listener failure restores pool hooks and cancels reconnect attempts', async () => {
  let attempts = 0
  const originalHook = () => {}
  const pool = Object.assign(new EventEmitter(), {
    options: { idleTimeoutMillis: 123, onConnect: originalHook },
    connect: async () => { attempts++; throw new Error('unavailable') },
  })
  await assert.rejects(listenForDatabaseChannels(pool as never, { example: () => {} }, () => {}, 1), /unavailable/)
  await delay(10)
  assert.equal(attempts, 1)
  assert.equal(pool.options.idleTimeoutMillis, 123)
  assert.equal(pool.options.onConnect, originalHook)
  assert.equal(pool.listenerCount('remove'), 0)
  assert.equal(pool.listenerCount('error'), 0)
})

test('stop waits for an in-flight reconnect and releases a late connection without restoring listeners', async () => {
  let attempts = 0
  let releaseLate = 0
  let unblock!: () => void
  const gate = new Promise<void>(resolve => { unblock = resolve })
  const first = Object.assign(new EventEmitter(), { query: async () => {}, release: () => {} })
  const late = Object.assign(new EventEmitter(), { query: async () => { assert.fail('stopped listener cannot LISTEN again') }, release: () => { releaseLate++ } })
  const pool = Object.assign(new EventEmitter(), {
    options: { idleTimeoutMillis: 100, onConnect: undefined as undefined | ((client: unknown) => Promise<void>) },
    connect: async () => {
      const client = ++attempts === 1 ? first : late
      if (attempts > 1) await gate
      await pool.options.onConnect?.(client)
      return client
    },
  })
  const stop = await listenForDatabaseChannels(pool as never, { example: () => {} }, () => {}, 1)
  pool.emit('remove', first)
  for (let i = 0; i < 20 && attempts < 2; i++) await delay(2)
  assert.equal(attempts, 2)
  let finished = false
  const stopping = stop().then(() => { finished = true })
  await Promise.resolve()
  assert.equal(finished, false)
  unblock()
  await stopping
  assert.equal(releaseLate, 1)
  assert.equal(late.listenerCount('notification'), 0)
  await delay(5)
  assert.equal(attempts, 2)
})
