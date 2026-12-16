import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope } from './quote-access.js'
import { getPreRecognitionJob } from './pre-recognition.js'
import { subscribePreRecognitionEvents, type PreRecognitionEvent } from './pre-recognition-events.js'
import { subscribeQuoteEvents, type QuoteEvent } from './quote-events.js'
import { createAsyncTaskLimiter, createCoalescingEventQueue } from './quote-sse-queue.js'
import { loadQuoteSsePayload, quoteScopeChanged } from './quote-sse.js'
import { loadQuoteSseVisibility } from './quote-sse-visibility.js'
import { registerQuoteListVisibility } from './quote-list-visibility.js'
import { testRecordScopeError } from './test-record-scope.js'

export async function registerQuoteEventRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const realtimeReadConcurrency = Math.max(1, Math.min(2, config.DB_POOL_MAX - 2))
  const realtimeReadLimiter = createAsyncTaskLimiter(realtimeReadConcurrency)
  const permissionReadConcurrency = Math.max(1, Math.min(2, config.DB_POOL_MAX - 2))
  const permissionReadLimiter = createAsyncTaskLimiter(permissionReadConcurrency)
  app.get<{ Querystring: { scope?: string } }>('/api/quotes/events', async (request, reply) => {
    const disconnected = () => request.raw.aborted || request.raw.socket.destroyed || reply.raw.destroyed || reply.raw.writableEnded
    const session = await getSessionUser(request, config, pool)
    if (disconnected()) return
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scopeError = testRecordScopeError(request.query.scope, session.unionId)
    if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
    const scope = await getQuoteScope(pool, session)
    if (disconnected()) return
    reply.hijack()
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    reply.raw.flushHeaders()
    const sseConnection = { end: () => cleanup() }
    const lifecycle = app as FastifyInstance & {
      __aibjSseConnections?: Set<{ end: () => void }>
      __aibjIsDraining?: () => boolean
    }
    const connectionRegistry = lifecycle.__aibjSseConnections
    let closed = false
    let visibility: Awaited<ReturnType<typeof loadQuoteSseVisibility>> | undefined
    let finishInitialization!: (ready: boolean) => void
    const initialized = new Promise<boolean>(resolve => { finishInitialization = resolve })
    let unsubscribeQuote: () => void = () => undefined
    let unsubscribePreRecognition: () => void = () => undefined
    let unregisterVisibility: () => void = () => undefined
    let heartbeat: NodeJS.Timeout | null = null
    let permissionCheck: NodeJS.Timeout | null = null
    let quoteQueue: ReturnType<typeof createCoalescingEventQueue<QuoteEvent>> | null = null
    let preRecognitionQueue: ReturnType<typeof createCoalescingEventQueue<PreRecognitionEvent>> | null = null
    const cleanup = () => {
      if (closed) return
      closed = true
      finishInitialization(false)
      visibility?.clear()
      unregisterVisibility()
      if (heartbeat) clearInterval(heartbeat)
      if (permissionCheck) clearInterval(permissionCheck)
      quoteQueue?.stop()
      preRecognitionQueue?.stop()
      unsubscribeQuote()
      unsubscribePreRecognition()
      connectionRegistry?.delete(sseConnection)
      if (!reply.raw.writableEnded && !reply.raw.destroyed) reply.raw.end()
    }
    connectionRegistry?.add(sseConnection)
    request.raw.once('close', cleanup)
    request.raw.once('aborted', cleanup)
    reply.raw.once('close', cleanup)
    reply.raw.once('finish', cleanup)
    const revalidate = async () => {
      if (closed || reply.raw.writableEnded || reply.raw.destroyed) return false
      return permissionReadLimiter.run(async () => {
        if (closed || reply.raw.writableEnded || reply.raw.destroyed) return false
        try {
          const currentSession = await getSessionUser(request, config, pool)
          if (!currentSession) { cleanup(); return false }
          const currentScope = await getQuoteScope(pool, currentSession)
          if (quoteScopeChanged(scope, currentScope)) { cleanup(); return false }
          return !closed && !reply.raw.writableEnded && !reply.raw.destroyed
        } catch (error) {
          request.log.warn({ err: error }, 'Quote SSE permission revalidation failed')
          cleanup()
          return false
        }
      })
    }
    const send = async (event: QuoteEvent) => {
      if (!await initialized) return
      if (closed || reply.raw.writableEnded || reply.raw.destroyed) return
      if (event.action === 'supplier_roster_changed') {
        if (await revalidate()) reply.raw.write('event: supplier_roster.updated\ndata: {}\n\n')
        return
      }
      try {
        await realtimeReadLimiter.run(async () => {
          if (closed || reply.raw.writableEnded || reply.raw.destroyed) return
          const payload = await loadQuoteSsePayload(pool, scope, event, request.query.scope)
          if (await revalidate()) {
            if (payload) {
              if (payload.action === 'deleted') visibility?.forget(payload)
              else visibility?.remember(payload)
              reply.raw.write(`event: quote.updated\ndata: ${JSON.stringify(payload)}\n\n`)
            } else if (visibility?.forget(event)) {
              // Only a previously visible row invalidates this connection; disclose no identity.
              reply.raw.write('event: quote.scope_changed\ndata: {}\n\n')
            }
          }
        })
      } catch (error) {
        request.log.warn({ err: error, recordId: event.recordId, localId: event.localId }, 'Quote event scope check failed')
      }
    }
    const sendPreRecognition = async (event: PreRecognitionEvent) => {
      if (!await initialized) return
      if (closed || reply.raw.writableEnded || reply.raw.destroyed) return
      if (event.salespersonUnionId !== session.unionId) return
      try {
        await realtimeReadLimiter.run(async () => {
          if (closed || reply.raw.writableEnded || reply.raw.destroyed) return
          const payload = await getPreRecognitionJob(pool, event.jobId, session.unionId)
          if (payload && await revalidate()) {
            reply.raw.write(`event: pre_recognition.updated\ndata: ${JSON.stringify(payload)}\n\n`)
          }
        })
      } catch (error) {
        request.log.warn({ err: error, jobId: event.jobId }, 'Pre-recognition event scope check failed')
      }
    }
    if (!closed && !lifecycle.__aibjIsDraining?.()) {
      quoteQueue = createCoalescingEventQueue(
        (event: QuoteEvent) => event.action === 'supplier_roster_changed' ? 'supplier-roster' : event.localId || event.recordId,
        send,
        (error, event) => request.log.warn({ err: error, action: event.action, recordId: event.recordId, localId: event.localId }, 'Quote SSE event dispatch failed'),
      )
      preRecognitionQueue = createCoalescingEventQueue(
        (event: PreRecognitionEvent) => event.jobId,
        sendPreRecognition,
        (error, event) => request.log.warn({ err: error, jobId: event.jobId }, 'Pre-recognition SSE event dispatch failed'),
      )
      unsubscribeQuote = subscribeQuoteEvents((event) => quoteQueue?.enqueue(event))
      unsubscribePreRecognition = subscribePreRecognitionEvents((event) => preRecognitionQueue?.enqueue(event))
    }
    if (!closed && !lifecycle.__aibjIsDraining?.()) {
      try {
        // Subscribe first. Queues wait outside the limiter so snapshot reads cannot deadlock.
        await realtimeReadLimiter.run(async () => {
          if (closed || reply.raw.writableEnded || reply.raw.destroyed) return
          const snapshot = await loadQuoteSseVisibility(pool, scope, request.query.scope)
          if (!await revalidate()) { snapshot.clear(); return }
          visibility = snapshot
          unregisterVisibility = registerQuoteListVisibility(app, {
            scope, visibility,
            invalidate: () => {
              if (!closed && !reply.raw.writableEnded && !reply.raw.destroyed) reply.raw.write('event: quote.scope_changed\ndata: {}\n\n')
            },
          }, request.query.scope)
          reply.raw.write('event: ready\ndata: {"ok":true}\n\n')
          finishInitialization(true)
        })
      } catch (error) {
        request.log.warn({ err: error }, 'Quote SSE visibility initialization failed')
        cleanup()
      }
    }
    if (closed || disconnected() || lifecycle.__aibjIsDraining?.()) return cleanup()
    heartbeat = setInterval(() => {
      if (disconnected()) return cleanup()
      reply.raw.write(': heartbeat\n\n')
    }, 25_000).unref()
    permissionCheck = setTimeout(() => {
      if (closed || disconnected()) return cleanup()
      void revalidate()
      permissionCheck = setInterval(() => { void revalidate() }, 25_000).unref()
    }, Math.floor(Math.random() * 5_000)).unref()
  })
}
