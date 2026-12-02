import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_FILES, MAX_IMAGE_UPLOAD_TOTAL_BYTES, multipartLimitError } from '../../shared/upload-limits.js'
import { createLocalQuotes, getQuoteByIdOrFeishu, quoteRowFromDb, type LocalQuoteProduct } from './quote-store.js'
import { parseProductsInput, quoteCreationFingerprint, readQuoteCreationIdempotencyKey } from './quote-create-routes.js'
import type { BaseImage } from './feishu-base.js'
import { canCreateQuote, getQuoteScope } from './quote-access.js'
import { canAccessTestRecord } from './test-record-scope.js'
import { resolveExternalApiIdentity } from './public-api-auth.js'

export async function registerPublicQuoteApi(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/public/quotes', async (request, reply) => {
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const identity = await resolveExternalApiIdentity(request, config, pool)
    if ('error' in identity) {
      const status = identity.error === 'invalid_bearer_token' ? 401 : 503
      return reply.code(status).send({ error: identity.error, requestId: request.id })
    }
    const quoteScope = await getQuoteScope(pool, identity.user)
    if (!canCreateQuote(quoteScope)) return reply.code(403).send({ error: 'api_identity_not_allowed', requestId: request.id })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required', requestId: request.id })
    let idempotencyKey: string | null
    try {
      idempotencyKey = readQuoteCreationIdempotencyKey(request.headers['idempotency-key'])
    } catch {
      return reply.code(400).send({ error: 'quote_creation_idempotency_key_invalid', requestId: request.id })
    }
    let products: ReturnType<typeof parseProductsInput> = []
    let productsFieldSeen = false
    const images = new Map<string, BaseImage>()
    let imageBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'context') return reply.code(400).send({ error: 'versioned_creation_endpoint_required', requestId: request.id })
        if (part.type === 'field' && part.fieldname === 'products') {
          if (productsFieldSeen) return reply.code(400).send({ error: 'invalid_products_json', requestId: request.id })
          productsFieldSeen = true
          products = parseProductsInput(part.value)
          if (!products) return reply.code(400).send({ error: 'invalid_products_json', requestId: request.id })
        } else if (part.type === 'file') {
          if (!part.mimetype.startsWith('image/')) return reply.code(415).send({ error: 'image_type_invalid', requestId: request.id })
          const buffer = await part.toBuffer()
          imageBytes += buffer.byteLength
          if (imageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large', requestId: request.id })
          if (images.size >= MAX_IMAGE_UPLOAD_FILES) return reply.code(400).send({ error: 'image_too_many', requestId: request.id })
          images.set(part.fieldname, { filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      const limit = multipartLimitError(error)
      if (limit === 'image_too_large') return reply.code(413).send({ error: limit, requestId: request.id })
      if (limit === 'image_too_many') return reply.code(400).send({ error: limit, requestId: request.id })
      throw error
    }
    if (!products || products.length === 0) return reply.code(400).send({ error: 'invalid_products', requestId: request.id })
    const normalized: LocalQuoteProduct[] = products.map((product) => ({
      description: (product.description ?? '').trim(), material: (product.material ?? '').trim(), style: (product.style ?? '').trim(), customer: (product.customer ?? '').trim(), sku: (product.sku ?? '').trim(),
      images: (product.imageFields ?? []).map((field) => images.get(field)).filter((item): item is BaseImage => Boolean(item)),
      cadImages: (product.cadImageFields ?? []).map((field) => images.get(field)).filter((item): item is BaseImage => Boolean(item)),
    }))
    if (products.some((product) => (product.cadImageFields ?? []).some((field) => !images.has(field)))) {
      return reply.code(400).send({ error: 'product_cad_images_invalid', requestId: request.id })
    }
    if (normalized.some((product) => !product.description || !product.material || !product.style || !product.customer || product.images.length === 0)) {
      return reply.code(400).send({ error: 'product_fields_required', requestId: request.id })
    }
    let localIds: string[]
    try {
      localIds = await createLocalQuotes(pool, config, normalized, identity.user, idempotencyKey ? { key: idempotencyKey, fingerprint: quoteCreationFingerprint(normalized) } : undefined)
    } catch (error) {
      request.log.error({ err: error, app: identity.app }, 'Public quote creation failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_cad_upload_forbidden') return reply.code(403).send({ error: code, requestId: request.id })
      if (code === 'image_too_large' || code === 'image_total_too_large') return reply.code(413).send({ error: code, requestId: request.id })
      if (code === 'product_cad_images_invalid' || code === 'product_image_invalid' || code === 'product_image_type_invalid' || code === 'product_fields_required' || code === 'product_images_required' || code === 'image_too_small') return reply.code(400).send({ error: code, requestId: request.id })
      if (code === 'quote_creation_idempotency_key_reused' || code === 'quote_creation_idempotency_key_invalid' || code === 'quote_creation_idempotency_in_progress') return reply.code(409).send({ error: code, requestId: request.id })
      return reply.code(500).send({ error: 'local_quote_create_failed', requestId: request.id })
    }
    const records = []
    for (const localId of localIds) {
      const row = await getQuoteByIdOrFeishu(pool, localId)
      if (!row || !canAccessTestRecord(row, identity.user.unionId)) continue
      const mapped = quoteRowFromDb(row)
      records.push({ recordId: mapped.feishuRecordId, localId: mapped.localId, status: mapped.recognitionStatus, startedAt: mapped.recognitionStartedAt, completedAt: mapped.recognitionCompletedAt, result: mapped.recognitionResult, quote: mapped })
    }
    return { app: identity.app, records }
  })
}
