import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { listenForQuoteEvents, parseQuoteNotifyPayload, publishQuoteUpdated, subscribeQuoteEvents } from './quote-events.js'

test('publishes quote events through PostgreSQL notifications', async () => {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const pool = {
    query: async (sql: string, values: unknown[]) => { calls.push({ sql, values }) },
  } as never

  await publishQuoteUpdated(pool, { recordId: 'rec-1', localId: 'local-1', tableId: 'tbl-1', action: 'updated' })

  assert.deepEqual(calls, [{
    sql: 'SELECT pg_notify($1, $2)',
    values: ['aibj_quote_updated', JSON.stringify({ recordId: 'rec-1', localId: 'local-1', tableId: 'tbl-1', action: 'updated' })],
  }])
})

test('relays PostgreSQL quote notifications to SSE subscribers', async () => {
  const client = Object.assign(new EventEmitter(), {
    query: async () => undefined,
    release: () => undefined,
  })
  const pool = { connect: async () => client } as never
  const received: Array<{ recordId: string }> = []
  const unsubscribe = subscribeQuoteEvents((event) => received.push(event))
  const stop = await listenForQuoteEvents(pool, (error) => { throw error })

  client.emit('notification', {
    channel: 'aibj_quote_updated',
    payload: JSON.stringify({ recordId: 'rec-2', localId: 'local-2', tableId: 'tbl-2', action: 'updated' }),
  })

  assert.deepEqual(received, [{ recordId: 'rec-2', localId: 'local-2', tableId: 'tbl-2', action: 'updated' }])
  unsubscribe()
  await stop()
})

test('accepts notify payloads that only have localId and action', () => {
  assert.deepEqual(parseQuoteNotifyPayload({ localId: 'local-3', action: 'pricing_updated' }), {
    recordId: '',
    localId: 'local-3',
    tableId: '',
    action: 'pricing_updated',
  })
  assert.equal(parseQuoteNotifyPayload({ action: 'updated' }), null)
  assert.equal(parseQuoteNotifyPayload({ recordId: 'rec-3', tableId: 'tbl-3' }), null)
})

test('relays localId-only PostgreSQL notifications to SSE subscribers', async () => {
  const client = Object.assign(new EventEmitter(), {
    query: async () => undefined,
    release: () => undefined,
  })
  const pool = { connect: async () => client } as never
  const received: Array<{ recordId: string; localId?: string; action: string }> = []
  const unsubscribe = subscribeQuoteEvents((event) => received.push(event))
  const stop = await listenForQuoteEvents(pool, (error) => { throw error })

  client.emit('notification', {
    channel: 'aibj_quote_updated',
    payload: JSON.stringify({ localId: 'local-4', action: 'detail_updated' }),
  })

  assert.deepEqual(received, [{ recordId: '', localId: 'local-4', tableId: '', action: 'detail_updated' }])
  unsubscribe()
  await stop()
})
