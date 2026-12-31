import { timingSafeEqual } from 'node:crypto'
import { registerDataTablePermissionRoutes } from './data-table-permission-routes.js'
import { registerDocumentRelationshipRoutes } from './document-relationship-routes.js'
import { registerBusinessRecordIdRoutes } from './business-record-id-routes.js'
import cors from '@fastify/cors'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { checkReadiness } from './readiness-check.js'
import { registerFeishuAuth } from './feishu-auth.js'
import { registerLegacyRecordRoutes } from './legacy-record-routes.js'
import { registerQuoteRoutes } from './quotes.js'
import { registerQuoteListRoutes } from './quote-list-routes.js'
import { registerQuoteEventRoutes } from './quote-sse-routes.js'
import { registerQuoteCopyDeleteRoutes } from './quote-copy-delete-routes.js'
import { registerQuoteExportRoute } from './quote-export.js'
import { registerQuoteMediaRoutes } from './quote-media-routes.js'
import { registerQuoteImageRoutes } from './quote-image-routes.js'
import { registerQuoteDetailRoutes } from './quote-details.js'
import { registerQuotePricingRoutes } from './quote-pricing.js'
import { registerQuoteCommentRoutes } from './quote-comments.js'
import { registerFeishuEventRoutes } from './feishu-events.js'
import { registerNotificationRoutes } from './notifications.js'
import { registerReferenceTableViewRoutes } from './reference-table-views.js'
import { registerAdminRoutes } from './admin.js'
import { registerQuoteWorkflowRoutes } from './quote-workflow.js'
import { registerQuoteOperationRecordRoutes } from './quote-operation-records.js'
import { registerProductionOrderRoutes } from './production-orders.js'
import { registerProductionInventoryExportRoute } from './production-inventory-export.js'
import { registerProductionCustomExportRoutes } from './production-custom-export.js'
import { registerWorkspaceCustomExportRoutes } from './workspace-custom-export.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { registerProductionManualCreateRoute } from './production-order-manual.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { registerProductionOrderCommentRoutes } from './production-order-comments.js'
import { registerDesignDevOrderRoutes } from './design-dev-orders.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { registerLaborListExportRoute } from './labor-list-export.js'
import { registerLaborDetailExportRoute } from './labor-detail-export.js'
import { registerContractRoutes } from './contract-routes.js'
import { loadCollaborationConfig } from './supplier-collaboration-outbox.js'
import { registerSupplierCollaborationRoutes } from './supplier-collaboration-routes.js'
import { registerSrmDeliveryProgressRoutes } from './srm-delivery-progress.js'
import { registerBatchPreflightRoutes } from './batch-preflight-routes.js'
import { registerNewQuoteWorkspaceRoutes } from './new-quote-workspaces.js'
import { registerLaborBatchFinalResultsRoutes } from './labor-batch-final-results.js'
import { registerLaborBatchSupplierRoutes } from './labor-batch-suppliers.js'
import { registerLaborCommentRoutes } from './labor-comments.js'
import { registerLaborSyncRoutes } from './labor-sync-routes.js'
import { registerLaborLinkQuoteRoutes } from './labor-link-quote.js'
import { registerLaborLocalDeleteRoutes } from './labor-local-delete.js'
import { registerAccessRequestRoutes } from './access-requests.js'
import { registerWorkflowNextRoutes } from './workflow-next.js'
import { registerReferenceDataRoutes } from './reference-data-routes.js'
import { registerDataWorkspaceViewRoutes } from './data-workspace-views.js'
import { registerDataWorkspaceNavOrderRoutes } from './data-workspace-nav-order.js'
import { registerBusinessOverviewRoutes } from './business-overview-routes.js'
import { registerExchangeRateRoutes } from './exchange-rates.js'
import { registerPublicQuoteApi } from './public-quote-api.js'
import { registerPublicLaborApi } from './public-labor-api.js'
import { registerPublicProjectApi } from './public-project-api.js'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_FILES, multipartLimitError } from '../../shared/upload-limits.js'
import { requestCorrelationId } from '../../shared/request-correlation.js'
import { runWithRequestContext } from '../../shared/request-context.js'
import { serializeError, serializeRequest } from './log-safety.js'
import { registerSystemMonitoringRoutes } from './system-monitoring-routes.js'

type AppLifecycle = {
  requestShutdown?: () => void | Promise<void>
  registerDrain?: (drain: () => void) => void
  registerDrainWait?: (waitForDrain: () => Promise<void>) => void
  drainTimeoutMs?: number
}

function timingSafeTokenEqual(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string') return false
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function buildApp(config: AppConfig, pool: Pool | null, lifecycle: AppLifecycle = {}): Promise<FastifyInstance> {
  let draining = false
  let activeRequests = 0
  let drainSweepTimer: ReturnType<typeof setInterval> | undefined
  const trackedRequests = new WeakSet<object>()
  const startedResponses = new WeakSet<object>()
  const inflightRequests = new Map<object, { raw: { aborted?: boolean; destroyed?: boolean }; replyRaw: { destroyed?: boolean; writableFinished?: boolean; socket?: { destroyed?: boolean } | null } }>()
  const sseConnections = new Set<{ end: () => void }>()
  const drainWaiters = new Set<() => void>()
  const resolveDrainWaiters = () => {
    if (activeRequests !== 0) return
    for (const resolve of drainWaiters) resolve()
    drainWaiters.clear()
  }
  const finishTrackedRequest = (request: object) => {
    if (!trackedRequests.has(request)) return
    trackedRequests.delete(request)
    inflightRequests.delete(request)
    activeRequests = Math.max(0, activeRequests - 1)
    resolveDrainWaiters()
  }
  const requestSocketGone = (sockets: { raw: { aborted?: boolean; destroyed?: boolean }; replyRaw: { destroyed?: boolean; writableFinished?: boolean; socket?: { destroyed?: boolean } | null } }) =>
    Boolean(sockets.raw.aborted || sockets.raw.destroyed || sockets.replyRaw.destroyed || sockets.replyRaw.writableFinished || sockets.replyRaw.socket?.destroyed)
  const sweepStartedDeadRequests = () => {
    for (const [request, sockets] of inflightRequests) {
      if (!startedResponses.has(request)) continue
      if (requestSocketGone(sockets)) finishTrackedRequest(request)
    }
  }
  const beginDrain = () => {
    if (!draining) {
      draining = true
      for (const connection of sseConnections) connection.end()
    }
    sweepStartedDeadRequests()
    if (!drainSweepTimer) {
      drainSweepTimer = setInterval(sweepStartedDeadRequests, 250)
      drainSweepTimer.unref()
    }
  }
  const app = Fastify({
    bodyLimit: 2 * 1024 * 1024,
    genReqId: (request) => requestCorrelationId(request.headers['x-aibj-request-id']),
    logger: {
      level: config.NODE_ENV === 'production' ? 'info' : 'debug',
      // Always route request child loggers through the managed write hook.
      // Do not depend on Pino detecting a replaced stdout.write automatically.
      stream: process.stdout,
      serializers: {
        req: serializeRequest,
        err: serializeError,
      },
    },
  })
  Object.assign(app, {
    __aibjSseConnections: sseConnections,
    __aibjIsDraining: () => draining,
  })
  lifecycle.registerDrain?.(beginDrain)
  lifecycle.registerDrainWait?.(async () => {
    if (activeRequests === 0) return
    const timeoutMs = lifecycle.drainTimeoutMs ?? 15_000
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        drainWaiters.delete(finish)
        resolve()
      }
      const timer = setTimeout(finish, timeoutMs)
      timer.unref?.()
      drainWaiters.add(finish)
    })
  })
  app.addHook('onClose', async () => {
    if (!drainSweepTimer) return
    clearInterval(drainSweepTimer)
    drainSweepTimer = undefined
  })

  app.addHook('onRequest', (request, _reply, done) => {
    runWithRequestContext({
      requestId: request.id,
      route: request.routeOptions.url ?? 'unmatched',
    }, done)
  })

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id)
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'strict-origin-when-cross-origin')
    const path = request.url.split('?', 1)[0]
    const internal = path.startsWith('/internal/')
    if (draining && !internal && path !== '/healthz' && path !== '/readyz') {
      reply.header('retry-after', '1')
      return reply.code(503).send({ error: 'server_draining', requestId: request.id })
    }
    // SSE connections are closed explicitly during drain and must not block HTTP drain.
    if (!internal && path !== '/healthz' && path !== '/readyz' && path !== '/api/quotes/events') {
      activeRequests += 1
      trackedRequests.add(request)
      inflightRequests.set(request, { raw: request.raw, replyRaw: reply.raw })
      const releaseIfResponseStarted = () => {
        if (startedResponses.has(request)) finishTrackedRequest(request)
      }
      request.raw.once('close', releaseIfResponseStarted)
      reply.raw.once('close', releaseIfResponseStarted)
    }
  })

  app.addHook('onResponse', async (request) => {
    finishTrackedRequest(request)
  })

  registerSystemMonitoringRoutes(app, config, pool, () => ({ active: activeRequests, sseConnections: sseConnections.size }))

  app.addHook('onSend', async (request, _reply, payload) => {
    startedResponses.add(request)
    // Handler has produced a payload. Aborted clients skip onResponse; cutover can also
    // drop the socket after onSend, so close listeners release once the response started.
    if (request.raw.aborted || request.raw.destroyed) finishTrackedRequest(request)
    return payload
  })

  app.setErrorHandler((error, request, reply) => {
    const failure = (error instanceof Error ? error : new Error(String(error))) as FastifyError
    request.log.error({ err: failure }, 'Unhandled request error')
    if (reply.sent) return
    const limit = multipartLimitError(failure)
    if (limit === 'image_too_large') return reply.code(413).send({ error: limit, requestId: request.id })
    if (limit === 'image_too_many') return reply.code(400).send({ error: limit, requestId: request.id })
    const statusCode = typeof failure.statusCode === 'number' && failure.statusCode >= 400 && failure.statusCode < 500
      ? failure.statusCode
      : 500
    return reply.code(statusCode).send({
      error: statusCode === 500 ? 'internal_server_error' : failure.code || 'request_failed',
      requestId: request.id,
    })
  })

  app.setNotFoundHandler((request, reply) => {
    request.log.warn('Route not found')
    return reply.code(404).send({ error: 'not_found', requestId: request.id })
  })

  await app.register(cors, { origin: false })
  await app.register(cookie)
  registerBusinessRecordIdRoutes(app, config, pool)
  await app.register(multipart, { limits: { files: MAX_IMAGE_UPLOAD_FILES, fileSize: MAX_IMAGE_UPLOAD_BYTES, fields: 20 } })
  if (config.NODE_ENV !== 'production') {
    await app.register(swagger, {
      openapi: {
        info: { title: '尚达 PCM API', version: '0.1.0' },
      },
    })
    await app.register(swaggerUi, { routePrefix: '/docs' })
  }
  await registerFeishuAuth(app, config, pool)
  await registerLegacyRecordRoutes(app, config, pool)
  await registerQuoteListRoutes(app, config, pool)
  await registerPublicQuoteApi(app, config, pool)
  await registerPublicLaborApi(app, config, pool)
  await registerPublicProjectApi(app, config, pool)
  await registerQuoteEventRoutes(app, config, pool)
  await registerQuoteCopyDeleteRoutes(app, config, pool)
  await registerQuoteExportRoute(app, config, pool)
  await registerQuoteRoutes(app, config, pool)
  await registerQuoteMediaRoutes(app, config, pool)
  await registerQuoteImageRoutes(app, config, pool)
  await registerQuoteDetailRoutes(app, config, pool)
  await registerQuotePricingRoutes(app, config, pool)
  await registerQuoteCommentRoutes(app, config, pool)
  await registerNotificationRoutes(app, config, pool)
  await registerReferenceTableViewRoutes(app, config, pool)
  await registerAdminRoutes(app, config, pool)
  await registerQuoteWorkflowRoutes(app, config, pool)
  await registerQuoteOperationRecordRoutes(app, config, pool)
  await registerProductionOrderRoutes(app, config, pool)
  await registerProductionWorkspaceRoutes(app, config, pool)
  await registerProductionInventoryExportRoute(app, config, pool)
  await registerProductionCustomExportRoutes(app, config, pool)
  await registerWorkspaceCustomExportRoutes(app, config, pool)
  await registerProductionManualCreateRoute(app, config, pool)
  await registerProductionOrderSaveRoute(app, config, pool)
  await registerProductionOrderCommentRoutes(app, config, pool)
  await registerDesignDevOrderRoutes(app, config, pool)
  await registerLaborListRoutes(app, config, pool)
  await registerLaborListExportRoute(app, config, pool)
  await registerLaborDetailExportRoute(app, config, pool)
  await registerContractRoutes(app, config, pool)
  await registerDocumentRelationshipRoutes(app, config, pool)
  await registerSupplierCollaborationRoutes(app, config, pool, loadCollaborationConfig(config))
  await registerSrmDeliveryProgressRoutes(app, config, pool)
  await registerBatchPreflightRoutes(app, config, pool)
  await registerNewQuoteWorkspaceRoutes(app, config, pool)
  await registerLaborBatchFinalResultsRoutes(app, config, pool)
  await registerLaborBatchSupplierRoutes(app, config, pool)
  await registerLaborCommentRoutes(app, config, pool)
  await registerLaborSyncRoutes(app, config, pool)
  registerLaborLinkQuoteRoutes(app, config, pool)
  await registerLaborLocalDeleteRoutes(app, config, pool)
  await registerAccessRequestRoutes(app, config, pool)
  await registerWorkflowNextRoutes(app, config, pool)
  await registerDataWorkspaceViewRoutes(app, config, pool)
  await registerDataWorkspaceNavOrderRoutes(app, config, pool)
  await registerDataTablePermissionRoutes(app, config, pool)
  await registerBusinessOverviewRoutes(app, config, pool)
  await registerExchangeRateRoutes(app, config, pool)
  await registerReferenceDataRoutes(app, config, pool)
  await registerFeishuEventRoutes(app, config, pool)

  app.get('/', async (_request, reply) => reply.redirect(config.WEB_BASE_URL))

  app.get('/healthz', {
    schema: {
      response: {
        200: {
          type: 'object',
          required: ['status'],
          properties: { status: { type: 'string' } },
        },
      },
    },
  }, async () => ({ status: 'ok' }))

  app.get('/readyz', async (request, reply) => {
    if (draining) return reply.code(503).send({ status: 'not_ready', reason: 'server_draining' })
    if (!pool) return reply.code(503).send({ status: 'not_ready', reason: 'database_not_configured' })
    const database = await checkReadiness(pool, request.log)
    if (!database.ok) return reply.code(503).send({ status: 'not_ready', reason: 'database_unavailable' })
    return {
      status: 'ready',
      databaseLatencyMs: database.latencyMs,
      ...(config.AIBJ_RELEASE_ID ? { releaseId: config.AIBJ_RELEASE_ID } : {}),
    }
  })

  if (config.INTERNAL_DRAIN_TOKEN) {
    const expectedDrainToken = config.INTERNAL_DRAIN_TOKEN
    const isAuthorized = (request: { headers: Record<string, string | string[] | undefined> }) =>
      timingSafeTokenEqual(request.headers['x-aibj-internal-token'], expectedDrainToken)
    app.get('/internal/status', async (request, reply) => {
      if (!isAuthorized(request)) return reply.code(404).send({ error: 'not_found' })
      return { draining, activeRequests }
    })
    app.post('/internal/drain', async (request, reply) => {
      if (!isAuthorized(request)) return reply.code(404).send({ error: 'not_found' })
      beginDrain()
      return { draining, activeRequests }
    })
    app.post('/internal/shutdown', async (request, reply) => {
      if (!isAuthorized(request)) return reply.code(404).send({ error: 'not_found' })
      beginDrain()
      setImmediate(() => { void lifecycle.requestShutdown?.() })
      return { shuttingDown: true, activeRequests }
    })
  }

  return app
}
