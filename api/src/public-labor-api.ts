import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_TOTAL_BYTES, multipartLimitError } from '../../shared/upload-limits.js'
import { STYLE_OPTIONS } from '../../shared/quote-product-options.js'
import { canCreateExcelProductionOrders, excelProductionOrderOriginsForRoles } from '../../shared/labor-actions.js'
import { resolveExternalApiIdentity } from './public-api-auth.js'
import { createLocalLaborEntries, type TrustedExternalLaborIdentity } from './local-labor-entry-create.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { designDevOrderFingerprint, type PreparedOrder } from './design-dev-orders.js'
import type { BaseImage } from './feishu-base.js'

const MAX_PUBLIC_ORDER_JSON_CHARS = 500_000
const MAX_IMAGES_PER_ORDER = 10
const MAX_ORDER_IMAGES = MAX_IMAGES_PER_ORDER * 2

const nonNegativeNumberText = z.string().trim().max(40).optional().default('').refine((value) => {
  if (!value) return true
  const number = Number(value)
  return Number.isFinite(number) && number >= 0
})

const publicOrderSchema = z.object({
  origin: z.literal('design_dev').optional().default('design_dev'),
  sku: z.string().trim().min(1).max(200),
  orderType: z.enum(['样品', '大货']),
  material: z.literal('不锈钢').optional(),
  style: z.union([z.enum(STYLE_OPTIONS), z.literal('')]).optional().default(''),
  productionRequirements: z.string().trim().max(8_000).optional().default(''),
  customerName: z.string().trim().max(200).optional().default(''),
  businessNote: z.string().trim().max(8_000).optional().default(''),
  supplierRemark: z.string().trim().max(8_000).optional().default(''),
  supplier: z.string().trim().max(200).optional().default(''),
  orderQuantity: nonNegativeNumberText,
  unitPrice: nonNegativeNumberText,
  gramWeight: z.string().trim().max(40).optional().default(''),
  imageFields: z.array(z.string().trim().min(1).max(120)).max(MAX_IMAGES_PER_ORDER).default([]),
  cadImageFields: z.array(z.string().trim().min(1).max(120)).max(MAX_IMAGES_PER_ORDER).default([]),
}).strict().superRefine((order, ctx) => {
  if (!order.imageFields.length) ctx.addIssue({ code: 'custom', message: 'product_images_required', path: ['imageFields'] })
  const names = [...order.imageFields, ...order.cadImageFields]
  if (new Set(names).size !== names.length) ctx.addIssue({ code: 'custom', message: 'image_references_duplicate', path: ['imageFields'] })
})

type PublicOrder = z.infer<typeof publicOrderSchema>

function unsupportedOrderFields(value: unknown) {
  if (!Array.isArray(value) || value.length !== 1 || !value[0] || typeof value[0] !== 'object' || Array.isArray(value[0])) return []
  const allowed = new Set(Object.keys(publicOrderSchema.shape))
  return Object.keys(value[0]).filter((key) => !allowed.has(key)).sort()
}

export function parsePublicOrder(value: unknown): { order: PublicOrder } | { error: string; fields?: string[] } {
  if (typeof value !== 'string' || value.length > MAX_PUBLIC_ORDER_JSON_CHARS) return { error: 'invalid_orders_json' }
  let parsed: unknown
  try { parsed = JSON.parse(value) } catch { return { error: 'invalid_orders_json' } }
  if (!Array.isArray(parsed) || parsed.length !== 1) return { error: 'single_order_required' }
  const unsupported = unsupportedOrderFields(parsed)
  if (unsupported.length) return { error: 'unsupported_order_fields', fields: unsupported }
  const result = publicOrderSchema.safeParse(parsed[0])
  return result.success ? { order: result.data } : { error: 'invalid_order_fields' }
}

function readRequiredIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) throw new Error('labor_api_idempotency_key_required')
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) {
    throw new Error('labor_api_idempotency_key_invalid')
  }
  return value.trim()
}

function identityErrorStatus(error: string) {
  return error === 'invalid_bearer_token' ? 401 : 503
}

export async function registerPublicLaborApi(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/public/labor-fee-confirmations/design-dev-orders', async (request, reply) => {
    if (!pool) return reply.code(503).send({ error: 'database_not_configured', requestId: request.id })
    const identity = await resolveExternalApiIdentity(request, config, pool)
    if ('error' in identity) {
      return reply.code(identityErrorStatus(identity.error)).send({ error: identity.error, requestId: request.id })
    }
    const roles = await getWorkspaceRoles(pool, identity.user)
    if (!hasLaborWorkspaceAccess(roles) || !canCreateExcelProductionOrders(roles)
      || !excelProductionOrderOriginsForRoles(roles).includes('design_dev')
      || !await hasPolicyAction(pool, identity.user, 'labor', 'labor.design_dev_order.create')) {
      return reply.code(403).send({ error: 'labor_api_identity_not_allowed', requestId: request.id })
    }
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required', requestId: request.id })

    let idempotencyKey: string
    try { idempotencyKey = readRequiredIdempotencyKey(request.headers['idempotency-key']) } catch (error) {
      const code = error instanceof Error ? error.message : 'labor_api_idempotency_key_invalid'
      return reply.code(400).send({ error: code, requestId: request.id })
    }

    let order: PublicOrder | null = null
    let ordersFieldSeen = false
    const images = new Map<string, BaseImage>()
    let imageBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field') {
          if (part.fieldname !== 'orders') return reply.code(400).send({ error: 'unexpected_multipart_field', requestId: request.id })
          if (ordersFieldSeen) return reply.code(400).send({ error: 'invalid_orders_json', requestId: request.id })
          ordersFieldSeen = true
          const parsed = parsePublicOrder(part.value)
          if ('error' in parsed) return reply.code(400).send({ error: parsed.error, ...(parsed.fields ? { fields: parsed.fields } : {}), requestId: request.id })
          order = parsed.order
        } else {
          if (!part.mimetype.startsWith('image/')) return reply.code(415).send({ error: 'image_type_invalid', requestId: request.id })
          if (images.has(part.fieldname)) return reply.code(400).send({ error: 'duplicate_image_file_field', requestId: request.id })
          if (images.size >= MAX_ORDER_IMAGES) return reply.code(400).send({ error: 'image_too_many', requestId: request.id })
          const buffer = await part.toBuffer()
          if (buffer.byteLength > MAX_IMAGE_UPLOAD_BYTES) return reply.code(413).send({ error: 'image_too_large', requestId: request.id })
          imageBytes += buffer.byteLength
          if (imageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large', requestId: request.id })
          images.set(part.fieldname, { filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      const limit = multipartLimitError(error)
      if (limit === 'image_too_large') return reply.code(413).send({ error: limit, requestId: request.id })
      if (limit === 'image_too_many') return reply.code(400).send({ error: limit, requestId: request.id })
      throw error
    }
    if (!ordersFieldSeen || !order) return reply.code(400).send({ error: 'invalid_orders_json', requestId: request.id })
    if (order.origin !== 'design_dev') return reply.code(403).send({ error: 'design_dev_order_origin_forbidden', requestId: request.id })
    if (order.orderQuantity && (!Number.isFinite(Number(order.orderQuantity)) || Number(order.orderQuantity) < 0)) {
      return reply.code(400).send({ error: 'design_dev_order_quantity_invalid', requestId: request.id })
    }
    if (order.unitPrice && (!Number.isFinite(Number(order.unitPrice)) || Number(order.unitPrice) < 0)) {
      return reply.code(400).send({ error: 'design_dev_order_unit_price_invalid', requestId: request.id })
    }
    const imageFieldNames = [...order.imageFields, ...order.cadImageFields]
    if (order.imageFields.length === 0 || imageFieldNames.some((field) => !images.has(field))
      || [...images.keys()].some((field) => !imageFieldNames.includes(field))) {
      return reply.code(400).send({ error: 'labor_api_image_references_invalid', requestId: request.id })
    }

    const prepared: PreparedOrder = {
      origin: 'design_dev',
      sku: order.sku,
      orderType: order.orderType,
      style: order.style,
      productionRequirements: order.productionRequirements,
      customerName: order.customerName,
      businessNote: order.businessNote,
      supplier: order.supplier,
      orderQuantity: order.orderQuantity,
      unitPrice: order.unitPrice,
      remark: order.supplierRemark,
      gramWeight: order.gramWeight,
      castingWeight: '',
      imageFields: order.imageFields,
      packagingImageFields: [],
      cadImageFields: order.cadImageFields,
      images: order.imageFields.map((field) => images.get(field)!),
      packagingImages: [],
      cadImages: order.cadImageFields.map((field) => images.get(field)!),
    }
    const trustedUser = {
      userId: identity.user.userId,
      unionId: identity.user.unionId,
      name: identity.user.name,
      avatarUrl: null,
      actingAsRole: null,
      grayEnabled: true,
    }
    const trustedExternalIdentity: TrustedExternalLaborIdentity = { app: identity.app, user: trustedUser }
    try {
      const result = await createLocalLaborEntries(
        pool,
        config,
        trustedUser,
        [prepared],
        request,
        { key: idempotencyKey, fingerprint: designDevOrderFingerprint([prepared]) },
        trustedExternalIdentity,
      )
      return {
        app: identity.app,
        requestId: request.id,
        created: result.created,
        records: result.records.map((record) => ({
          entityType: 'labor_fee_confirmation',
          orderId: record.orderId,
          sku: order!.sku,
          material: '不锈钢',
          status: record.status,
          syncStatus: record.syncStatus,
          productImageCount: prepared.images.length,
          cadImageCount: prepared.cadImages.length,
        })),
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      const status = (error as { statusCode?: number }).statusCode ?? 500
      if (code === 'design_dev_order_idempotency_key_reused' || code === 'design_dev_order_idempotency_in_progress') {
        return reply.code(409).send({ error: code, requestId: request.id })
      }
      if (code === 'design_dev_order_forbidden') return reply.code(403).send({ error: code, requestId: request.id })
      if (code === 'design_dev_order_quantity_invalid' || code === 'design_dev_order_unit_price_invalid' || code === 'design_dev_supplier_not_in_roster') {
        return reply.code(400).send({ error: code, requestId: request.id })
      }
      request.log.error({ app: identity.app, requestId: request.id, errorCode: code || 'local_labor_create_failed' }, 'Public labor creation failed')
      return reply.code(status >= 400 && status < 500 ? status : 500).send({
        error: status >= 400 && status < 500 ? code : 'local_labor_create_failed',
        requestId: request.id,
      })
    }
  })
}
