import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { listenForPreRecognitionEvents, parsePreRecognitionNotifyPayload, publishPreRecognitionUpdated, subscribePreRecognitionEvents } from './pre-recognition-events.js'

const event = {
  jobId: '11111111-1111-4111-8111-111111111111',
  clientProductId: 'product-1',
  salespersonUnionId: 'on_sales',
  status: 'waiting_ai' as const,
}

test('publishes pre-recognition events on a dedicated channel', async () => {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const pool = {
    query: async (sql: string, values: unknown[]) => { calls.push({ sql, values }) },
  } as never
  await publishPreRecognitionUpdated(pool, event)
  assert.deepEqual(calls, [{
    sql: 'SELECT pg_notify($1, $2)',
    values: ['aibj_pre_recognition', JSON.stringify(event)],
  }])
})

test('relays pre-recognition notifications to subscribers', async () => {
  const client = Object.assign(new EventEmitter(), {
    query: async () => undefined,
    release: () => undefined,
  })
  const pool = { connect: async () => client } as never
  const received: string[] = []
  const unsubscribe = subscribePreRecognitionEvents((item) => received.push(item.jobId))
  const stop = await listenForPreRecognitionEvents(pool, (error) => { throw error })
  client.emit('notification', { channel: 'aibj_pre_recognition', payload: JSON.stringify(event) })
  client.emit('notification', { channel: 'aibj_quote_updated', payload: JSON.stringify(event) })
  assert.deepEqual(received, [event.jobId])
  assert.equal(parsePreRecognitionNotifyPayload('{"status":"nope"}'), null)
  unsubscribe()
  await stop()
})
