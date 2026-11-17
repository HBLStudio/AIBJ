import type { Pool, PoolClient } from 'pg'
import { parseJsonObject } from '../../shared/json.js'

export type PreRecognitionEvent = {
  jobId: string
  clientProductId: string
  salespersonUnionId: string
  status: 'pending' | 'waiting_ai' | 'completed' | 'failed'
}

type Subscriber = (event: PreRecognitionEvent) => void

const preRecognitionEventChannel = 'aibj_pre_recognition'
const subscribers = new Set<Subscriber>()

export const subscribePreRecognitionEvents = (subscriber: Subscriber) => {
  subscribers.add(subscriber)
  return () => subscribers.delete(subscriber)
}

function dispatchPreRecognitionUpdated(event: PreRecognitionEvent) {
  subscribers.forEach((subscriber) => subscriber(event))
}

export function receivePreRecognitionNotification(payload: unknown) {
  const event = parsePreRecognitionNotifyPayload(payload)
  if (event) dispatchPreRecognitionUpdated(event)
}

export function parsePreRecognitionNotifyPayload(payload: unknown): PreRecognitionEvent | null {
  const event = parseJsonObject(payload)
  if (!event) return null
  const jobId = typeof event.jobId === 'string' ? event.jobId.trim() : ''
  const clientProductId = typeof event.clientProductId === 'string' ? event.clientProductId.trim() : ''
  const salespersonUnionId = typeof event.salespersonUnionId === 'string' ? event.salespersonUnionId.trim() : ''
  const status = event.status
  if (!jobId || !clientProductId || !salespersonUnionId) return null
  if (status !== 'pending' && status !== 'waiting_ai' && status !== 'completed' && status !== 'failed') return null
  return { jobId, clientProductId, salespersonUnionId, status }
}

export async function publishPreRecognitionUpdated(
  pool: { query: (sql: string, values?: unknown[]) => Promise<unknown> },
  event: PreRecognitionEvent,
) {
  await pool.query('SELECT pg_notify($1, $2)', [preRecognitionEventChannel, JSON.stringify(event)])
}

export async function listenForPreRecognitionEvents(pool: Pool, onError: (error: Error) => void): Promise<() => Promise<void>> {
  let client: PoolClient | null = null
  let stopped = false
  let reconnectTimer: NodeJS.Timeout | null = null
  let reconnecting = false
  const onNotification = (message: { channel: string; payload?: string }) => {
    if (message.channel !== preRecognitionEventChannel || !message.payload) return
    const event = parsePreRecognitionNotifyPayload(message.payload)
    if (!event) return
    dispatchPreRecognitionUpdated(event)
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
      await client.query(`LISTEN ${preRecognitionEventChannel}`)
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
    try { await client.query(`UNLISTEN ${preRecognitionEventChannel}`) } finally { detach() }
  }
}
