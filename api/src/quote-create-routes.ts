import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { type BaseImage } from './feishu-base.js'
import { createLocalQuotes, getQuoteByIdOrFeishu, quoteRowFromDb } from './quote-store.js'
import { getSessionUser } from './feishu-auth.js'
import { canCreateQuote, getQuoteScope } from './quote-access.js'
import { MAX_IMAGE_UPLOAD_FILES, MAX_IMAGE_UPLOAD_TOTAL_BYTES, multipartLimitError } from '../../shared/upload-limits.js'
import { MAX_PRODUCT_IMAGES } from './quote-store-formatters.js'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { imageContentType } from '../../shared/image-content-type.js'
import { readQuoteCreationBatch } from './quote-creation-batch.js'

type ProductInput = { description?: string; material?: string; style?: string; customer?: string; sku?: string; supplierNote?: string; imageFields?: string[]; cadImageFields?: string[] }
const MAX_PRODUCTS_JSON_CHARS = 500_000
const productsInputSchema = z.array(z.object({
  description: z.string().trim().max(2_000).optional().default(''),
  material: z.string().trim().max(100).optional().default(''),
  style: z.string().trim().max(100).optional().default(''),
  customer: z.string().trim().max(200).optional().default(''),
  sku: z.string().trim().max(200).optional().default(''),
  supplierNote: z.string().trim().max(2_000).optional(),
  imageFields: z.array(z.string().trim().min(1).max(120)).max(MAX_PRODUCT_IMAGES).optional().default([]),
  cadImageFields: z.array(z.string().trim().min(1).max(120)).max(10).optional().default([]),
})).min(1).max(100)

export function parseProductsInput(value: unknown, strict = false): ProductInput[] | null {
  if (typeof value !== 'string' || value.length > MAX_PRODUCTS_JSON_CHARS) return null
  try {
    const schema = strict ? z.array(productsInputSchema.element.strict()).length(1) : productsInputSchema
    const result = schema.safeParse(JSON.parse(value))
    return result.success ? result.data : null
  } catch {
    return null
  }
} 

export function readQuoteCreationIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) return null
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw new Error('quote_creation_idempotency_key_invalid')
  return value.trim()
}

export function quoteCreationFingerprint(products: Array<{ description: string; material: string; style: string; customer: string; sku?: string; supplierNote?: string; images: BaseImage[]; cadImages?: BaseImage[] }>) {
  const normalized = products.map((product) => ({
    description: product.description,
    material: product.material,
    style: product.style,
    customer: product.customer,
    sku: product.sku ?? '',
    ...(product.supplierNote?.trim() ? { supplierNote: product.supplierNote.trim() } : {}),
    images: product.images.map((image) => ({
      filename: image.filename,
      mimetype: image.mimetype,
      sha256: createHash('sha256').update(image.buffer).digest('hex'),
    })),
    ...((product.cadImages ?? []).length ? { cadImages: product.cadImages!.map((image) => ({ filename: image.filename, mimetype: image.mimetype, sha256: createHash('sha256').update(image.buffer).digest('hex') })) } : {}),
  }))
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

export async function registerQuoteCreateRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/quotes', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const createScope = await getQuoteScope(pool, sessionUser)
    if (!canCreateQuote(createScope)) return reply.code(403).send({ error: 'quote_create_forbidden' })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })
    let idempotencyKey: string | null
    try {
      idempotencyKey = readQuoteCreationIdempotencyKey(request.headers['idempotency-key'])
    } catch {
      return reply.code(400).send({ error: 'quote_creation_idempotency_key_invalid' })
    }
    let products: ProductInput[] = []
    let productsFieldSeen = false
    const images = new Map<string, BaseImage>()
    let imageBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'products') {
          if (productsFieldSeen) return reply.code(400).send({ error: 'invalid_products_json' })
          productsFieldSeen = true
          const parsed = parseProductsInput(part.value)
          if (!parsed) return reply.code(400).send({ error: 'invalid_products_json' })
          products = parsed
        } else if (part.type === 'file') {
          const buffer = await part.toBuffer()
          const mimetype = imageContentType(buffer)
          if (!mimetype) {
            request.log.warn({ field: part.fieldname, filename: part.filename, mimetype: part.mimetype }, 'Quote image type rejected')
            return reply.code(415).send({ error: 'image_type_invalid', details: part.filename || part.fieldname })
          }
          imageBytes += buffer.byteLength
          if (imageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large' })
          if (images.size >= MAX_IMAGE_UPLOAD_FILES) return reply.code(400).send({ error: 'image_too_many' })
          images.set(part.fieldname, { filename: part.filename || 'image.png', mimetype, buffer })
        }
      }
    } catch (error) {
      const limit = multipartLimitError(error)
      if (limit === 'image_too_large') return reply.code(413).send({ error: limit })
      if (limit === 'image_too_many') return reply.code(400).send({ error: limit })
      throw error
    }
    if (!Array.isArray(products) || products.length === 0 || products.length > 100) return reply.code(400).send({ error: 'invalid_products' })
    if (products.some((product) => (product.cadImageFields ?? []).some((field) => !images.has(field)))) {
      return reply.code(400).send({ error: 'product_cad_images_invalid' })
    }
    const normalized = products.map((product) => {
      const imageFields = Array.isArray(product.imageFields) ? product.imageFields : []
      return {
        description: String(product.description ?? '').trim(),
        material: String(product.material ?? '').trim(),
        style: String(product.style ?? '').trim(),
        customer: String(product.customer ?? '').trim(),
        sku: String(product.sku ?? '').trim(),
        supplierNote: String(product.supplierNote ?? '').trim(),
        images: imageFields.map((field) => images.get(field)).filter((item): item is BaseImage => Boolean(item)),
        cadImages: (Array.isArray(product.cadImageFields) ? product.cadImageFields : []).map((field) => images.get(field)).filter((item): item is BaseImage => Boolean(item)),
      }
    })
    if (normalized.some((product) => !product.description || !product.material || !product.style || !product.customer || product.images.length === 0 || product.cadImages.length > 10)) {
      return reply.code(400).send({ error: 'product_fields_required' })
    }
    let localIds: string[]
    let batch: ReturnType<typeof readQuoteCreationBatch>
    try {
      batch = readQuoteCreationBatch(request.headers['x-quote-upload-batch'], request.headers['x-quote-upload-seq'], normalized.length)
    } catch {
      return reply.code(400).send({ error: 'quote_creation_batch_invalid' })
    }
    try {
      localIds = await createLocalQuotes(pool, config, normalized, {
        userId: sessionUser.userId,
        unionId: sessionUser.unionId,
        name: sessionUser.name,
        actingAsRole: sessionUser.actingAsRole,
      }, idempotencyKey ? { key: idempotencyKey, fingerprint: quoteCreationFingerprint(normalized) } : undefined, batch)
    } catch (error) {
      request.log.error({ err: error }, 'Local quote creation failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_cad_upload_forbidden') return reply.code(403).send({ error: code })
      if (code === 'image_too_large' || code === 'image_total_too_large') return reply.code(413).send({ error: code })
      if (code === 'image_too_many') return reply.code(400).send({ error: code })
      if (code === 'product_image_invalid' || code === 'product_image_type_invalid' || code === 'product_fields_required' || code === 'product_images_required' || code === 'product_cad_images_invalid' || code === 'image_too_small') return reply.code(400).send({ error: code })
      if (code === 'quote_creation_idempotency_key_reused' || code === 'quote_creation_idempotency_key_invalid' || code === 'quote_creation_idempotency_in_progress') return reply.code(409).send({ error: code })
      return reply.code(500).send({ error: 'local_quote_create_failed' })
    }

    const records = []
    for (const localId of localIds) {
      const row = await getQuoteByIdOrFeishu(pool, localId)
      if (!row) continue
      const mapped = quoteRowFromDb(row)
      records.push({
        recordId: mapped.feishuRecordId,
        localId: mapped.localId,
        status: mapped.recognitionStatus,
        startedAt: mapped.recognitionStartedAt,
        completedAt: mapped.recognitionCompletedAt,
        result: mapped.recognitionResult,
        quote: mapped,
      })
    }
    return { records }
  })
}
