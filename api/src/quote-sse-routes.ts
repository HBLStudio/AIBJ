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
import { testRecordScopeError } from './test-record-scope.js'

export async function registerQuoteEventRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const realtimeReadConcurrency = Math.max(1, Math.min(4, config.DB_POOL_MAX - 2))
  const realtimeReadLimiter = createAsyncTaskLimiter(realtimeReadConcurrency)
  app.get<{ Querystring: { scope?: string } }>('/api/quotes/events', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scopeError = testRecordScopeError(request.query.scope, session.unionId)
    if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
    const scope = await getQuoteScope(pool, session)
    reply.hijack()
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    reply.raw.write('event: ready\ndata: {"ok":true}\n\n')
    const sseConnection = { end: () => reply.raw.end() }
    const lifecycle = app as FastifyInstance & {
      __aibjSseConnections?: Set<{ end: () => void }>
      __aibjIsDraining?: () => boolean
    }
    const connectionRegistry = lifecycle.__aibjSseConnections
    let closed = false
    let unsubscribeQuote: () => void = () => undefined
    let unsubscribePreRecognition: () => void = () => undefined
    let heartbeat: NodeJS.Timeout | null = null
    let permissionCheck: NodeJS.Timeout | null = null
    let quoteQueue: ReturnType<typeof createCoalescingEventQueue<QuoteEvent>> | null = null
    let preRecognitionQueue: ReturnType<typeof createCoalescingEventQueue<PreRecognitionEvent>> | null = null
    const cleanup = () => {
      if (closed) return
      closed = true
      if (heartbeat) clearInterval(heartbeat)
      if (permissionCheck) clearInterval(permissionCheck)
      quoteQueue?.stop()
      preRecognitionQueue?.stop()
      unsubscribeQuote()
      unsubscribePreRecognition()
      connectionRegistry?.delete(sseConnection)
      if (!reply.raw.writableEnded) reply.raw.end()
    }
    connectionRegistry?.add(sseConnection)
    request.raw.once('close', cleanup)
    request.raw.once('aborted', cleanup)
    reply.raw.once('close', cleanup)
    const revalidate = async () => {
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
    }
    const send = async (event: QuoteEvent) => {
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
            if (payload) reply.raw.write(`event: quote.updated\ndata: ${JSON.stringify(payload)}\n\n`)
            // A visible row may have just become hidden. Do not disclose its identity.
            else reply.raw.write('event: quote.scope_changed\ndata: {}\n\n')
          }
        })
      } catch (error) {
        request.log.warn({ err: error, recordId: event.recordId, localId: event.localId }, 'Quote event scope check failed')
      }
    }
    const sendPreRecognition = async (event: PreRecognitionEvent) => {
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
      heartbeat = setInterval(() => {
        if (!closed && !reply.raw.writableEnded && !reply.raw.destroyed) reply.raw.write(': heartbeat\n\n')
      }, 25_000)
      permissionCheck = setInterval(() => {
        void revalidate()
      }, 25_000)
    }
    if (lifecycle.__aibjIsDraining?.()) cleanup()
  })
}
