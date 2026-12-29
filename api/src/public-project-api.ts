import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { resolveExternalApiIdentity } from './public-api-auth.js'
import { createLocalQuotes } from './quote-store-create.js'
import { createLocalLaborEntries } from './local-labor-entry-create.js'
import { designDevOrderFingerprint } from './design-dev-orders.js'
import { quoteCreationFingerprint } from './quote-create-routes.js'
import { authorizeProjectCreation, projectCreationFingerprint, publicCreationError } from './public-project-owner.js'
import { projectLaborInput, projectQuoteInput, readProjectInput, requiredProjectKey } from './public-project-input.js'
import { readProjectReceipt } from './public-project-receipts.js'

function failure(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  const code = error instanceof Error ? error.message : 'public_creation_failed'
  const status = (error as { statusCode?: number })?.statusCode
    ?? (/idempotency_(key_reused|in_progress)/.test(code) ? 409 : /^(product_|image_)/.test(code) ? 400 : 500)
  const logFields = { errorCode: code, statusCode: status, requestId: request.id }
  if (status >= 500) request.log.error(logFields, 'Public project creation unavailable')
  else request.log.warn(logFields, 'Public project creation rejected')
  return reply.code(status).send({ error: status === 500 ? 'public_creation_result_unconfirmed' : code, requestId: request.id })
}

function logIdentityFailure(request: FastifyRequest, errorCode: string) {
  const statusCode = errorCode === 'invalid_bearer_token' ? 401 : 503
  const logFields = { errorCode, statusCode, requestId: request.id }
  if (statusCode >= 500) request.log.error(logFields, 'Public project identity unavailable')
  else request.log.warn(logFields, 'Public project identity rejected')
  return statusCode
}

export async function registerPublicProjectApi(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  for (const kind of ['quote', 'labor'] as const) {
    const url = kind === 'quote' ? '/api/public/v2/quotes' : '/api/public/v2/labor-fee-confirmations/design-dev-orders'
    app.post(url, async (request, reply) => {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured', requestId: request.id })
      const identity = await resolveExternalApiIdentity(request, config, pool)
      if ('error' in identity) return reply.code(logIdentityFailure(request, identity.error))
        .send({ error: identity.error, requestId: request.id })
      let saved = false
      try {
        const key = requiredProjectKey(request.headers['idempotency-key'])
        const { context, value, images } = await readProjectInput(request, kind)
        const product = kind === 'quote' ? projectQuoteInput(value, images) : null
        const order = kind === 'labor' ? projectLaborInput(value, images) : null
        const fingerprint = projectCreationFingerprint(identity.app, context,
          product ? quoteCreationFingerprint([product]) : designDevOrderFingerprint([order!]))
        const project = { identity, kind, key, context, fingerprint }
        await authorizeProjectCreation(pool, config, project)
        if (product) await createLocalQuotes(pool, config, [product], identity.user, undefined, undefined, project)
        else {
          const user = { ...identity.user, avatarUrl: null, actingAsRole: null, grayEnabled: true }
          await createLocalLaborEntries(pool, config, user, [order!], request, undefined, { app: identity.app, user }, project)
        }
        saved = true
        return { ...await readProjectReceipt(pool, config, identity, kind, key), requestId: request.id }
      } catch (error) {
        if (saved) return failure(new Error('public_creation_result_unconfirmed'), request, reply)
        return failure(error, request, reply)
      }
    })
  }
  app.get<{ Params: { kind: string } }>('/api/public/v2/creation-receipts/:kind', async (request, reply) => {
    if (!pool) return reply.code(503).send({ error: 'database_not_configured', requestId: request.id })
    const identity = await resolveExternalApiIdentity(request, config, pool)
    if ('error' in identity) return reply.code(logIdentityFailure(request, identity.error))
      .send({ error: identity.error, requestId: request.id })
    try {
      const kind = request.params.kind
      if (kind !== 'quote' && kind !== 'labor') throw publicCreationError('invalid_creation_kind')
      return { ...await readProjectReceipt(pool, config, identity, kind, requiredProjectKey(request.headers['idempotency-key'])), requestId: request.id }
    } catch (error) { return failure(error, request, reply) }
  })
}
