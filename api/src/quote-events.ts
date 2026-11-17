import type { Pool, PoolClient } from 'pg'
import { parseJsonObject } from '../../shared/json.js'
import { listenForDatabaseChannels } from './database-event-listener.js'
import { receivePreRecognitionNotification } from './pre-recognition-events.js'

type QuoteEvent = { recordId: string; localId?: string; tableId: string; action: string }
type Subscriber = (event: QuoteEvent) => void

const quoteEventChannel = 'aibj_quote_updated'
const subscribers = new Set<Subscriber>()

export const subscribeQuoteEvents = (subscriber: Subscriber) => {
  subscribers.add(subscriber)
  return () => subscribers.delete(subscriber)
}

function dispatchQuoteUpdated(event: QuoteEvent) {
  subscribers.forEach((subscriber) => subscriber(event))
}

export function parseQuoteNotifyPayload(payload: unknown): QuoteEvent | null {
  const event = parseJsonObject(payload)
  if (!event || typeof event.action !== 'string' || !event.action.trim()) return null
  const recordId = typeof event.recordId === 'string' ? event.recordId : ''
  const localId = typeof event.localId === 'string' && event.localId ? event.localId : undefined
  const tableId = typeof event.tableId === 'string' ? event.tableId : ''
  if (!recordId && !localId) return null
  return { recordId, localId, tableId, action: event.action }
}

export async function publishQuoteUpdated(pool: Pool, event: QuoteEvent) {
  await pool.query('SELECT pg_notify($1, $2)', [quoteEventChannel, JSON.stringify(event)])
}

export function listenForWorkspaceEvents(pool: Pool, onError: (error: Error) => void) {
  return listenForDatabaseChannels(pool, {
    [quoteEventChannel]: message => {
      const event = parseQuoteNotifyPayload(message.payload)
      if (event) dispatchQuoteUpdated(event)
    },
    aibj_pre_recognition: message => receivePreRecognitionNotification(message.payload),
  }, onError)
}

export async function listenForQuoteEvents(pool: Pool, onError: (error: Error) => void): Promise<() => Promise<void>> {
  let client: PoolClient | null = null
  let stopped = false
  let reconnectTimer: NodeJS.Timeout | null = null
  let reconnecting = false
  const onNotification = (message: { channel: string; payload?: string }) => {
    if (message.channel !== quoteEventChannel || !message.payload) return
    const event = parseQuoteNotifyPayload(message.payload)
    if (!event) return
    dispatchQuoteUpdated(event)
  }
  const detach = () => {
    if (!client) return
    client.off('notification', onNotification)
    client.off('error', onClientError)
    client.release()
    client = null
  }
  const scheduleReconnect = () => {
    if (stopped || reconnecting || reconnectTimer) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect().catch((error) => {
        onError(error instanceof Error ? error : new Error(String(error)))
        scheduleReconnect()
      })
    }, 2_000)
  }
  const onClientError = (error: Error) => {
    onError(error)
    detach()
    scheduleReconnect()
  }
  const connect = async () => {
    if (stopped || reconnecting || client) return
    reconnecting = true
    try {
      const next = await pool.connect()
      if (stopped) {
        next.release()
        return
      }
      client = next
      client.on('notification', onNotification)
      client.on('error', onClientError)
      await client.query(`LISTEN ${quoteEventChannel}`)
    } catch (error) {
      detach()
      throw error
    } finally {
      reconnecting = false
    }
  }
  await connect()
  return async () => {
    stopped = true
    if (reconnectTimer) clearTimeout(reconnectTimer)
    reconnectTimer = null
    if (!client) return
    try { await client.query(`UNLISTEN ${quoteEventChannel}`) } finally { detach() }
  }
}

export type { QuoteEvent }
