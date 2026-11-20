import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import {
  canCreateExcelProductionOrders,
  excelProductionOrderOriginsForRoles,
  type ExcelProductionOrderOrigin,
} from '../../shared/labor-actions.js'
import { MAX_IMAGE_UPLOAD_FILES, MAX_IMAGE_UPLOAD_TOTAL_BYTES, multipartLimitError } from '../../shared/upload-limits.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess } from './labor-workspace-access.js'
import type { BaseImage } from './feishu-base.js'
import { createLocalLaborEntries } from './local-labor-entry-create.js'
import { STYLE_OPTIONS } from '../../shared/quote-product-options.js'

const MAX_ORDERS = 100
const MAX_IMAGES_PER_ORDER = 10
const MAX_ORDERS_JSON_CHARS = 500_000

const imageFieldList = z.array(z.string().trim().min(1).max(120)).max(MAX_IMAGES_PER_ORDER)

const orderInputSchema = z.object({
  origin: z.enum(['design_dev', 'quoter']).default('design_dev'),
  sku: z.string().trim().min(1).max(200),
  orderType: z.enum(['样品', '大货']).optional(),
  style: z.union([z.enum(STYLE_OPTIONS), z.literal('')]).optional().default(''),
  productionRequirements: z.string().trim().max(8_000).optional().default(''),
  customerName: z.string().trim().max(200).optional().default(''),
  businessNote: z.string().trim().max(8_000).optional().default(''),
  supplier: z.string().trim().max(200).optional().default(''),
  orderQuantity: z.string().trim().max(40).optional().default(''),
  unitPrice: z.string().trim().max(40).optional().default(''),
  remark: z.string().trim().max(8_000).optional().default(''),
  gramWeight: z.string().trim().max(40).optional().default(''),
  castingWeight: z.string().trim().max(40).optional().default(''),
  imageFields: imageFieldList.default([]),
  packagingImageFields: imageFieldList.default([]),
  cadImageFields: imageFieldList.default([]),
}).superRefine((order, ctx) => {
  if (order.origin === 'design_dev' && !order.orderType) {
    ctx.addIssue({ code: 'custom', message: 'order_type_required', path: ['orderType'] })
  }
  if (order.origin === 'design_dev' && order.imageFields.length < 1 && order.packagingImageFields.length < 1) {
    ctx.addIssue({ code: 'custom', message: 'images_required', path: ['imageFields'] })
  }
})

const ordersInputSchema = z.array(orderInputSchema).min(1).max(MAX_ORDERS)

type OrderInput = z.infer<typeof orderInputSchema>
export type PreparedOrder = OrderInput & { images: BaseImage[]; packagingImages: BaseImage[]; cadImages: BaseImage[] }

export { assertDesignDevSuppliersInRoster } from './local-labor-entry-create.js'

export function canCreateDesignDevOrders(roles: Iterable<string>) {
  return canCreateExcelProductionOrders(roles)
}

export function allowedExcelProductionOrderOrigins(roles: Iterable<string>): ExcelProductionOrderOrigin[] {
  return excelProductionOrderOriginsForRoles(roles)
}

export function parseDesignDevOrdersInput(value: unknown): OrderInput[] | null {
  if (typeof value !== 'string' || value.length > MAX_ORDERS_JSON_CHARS) return null
  try {
    const parsed = ordersInputSchema.safeParse(JSON.parse(value))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function readIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) return null
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw new Error('design_dev_order_idempotency_key_invalid')
  return value.trim()
}

function imageFingerprint(images: BaseImage[]) {
  return images.map((image) => ({
    filename: image.filename,
    mimetype: image.mimetype,
    sha256: crypto.createHash('sha256').update(image.buffer).digest('hex'),
  }))
}

export function designDevOrderFingerprint(
  orders: Array<{
    origin?: ExcelProductionOrderOrigin
    sku: string
    orderType?: string
    style?: string
    productionRequirements: string
    customerName?: string
    businessNote?: string
    supplier: string
    orderQuantity: string
    unitPrice: string
    remark: string
    gramWeight: string
    castingWeight?: string
    images: BaseImage[]
    packagingImages?: BaseImage[]
    cadImages?: BaseImage[]
  }>,
) {
  const normalized = orders.map((order) => ({
    origin: order.origin ?? 'design_dev',
    ...((order.origin ?? 'design_dev') === 'design_dev' ? { orderType: order.orderType ?? '' } : {}),
    sku: order.sku,
    style: order.style ?? '',
    productionRequirements: order.productionRequirements,
    customerName: order.customerName ?? '',
    businessNote: order.businessNote ?? '',
    supplier: order.supplier,
    orderQuantity: order.orderQuantity,
    unitPrice: order.unitPrice,
    remark: order.remark,
    gramWeight: order.gramWeight,
    castingWeight: order.castingWeight ?? '',
    images: imageFingerprint(order.images),
    packagingImages: imageFingerprint(order.packagingImages ?? []),
    cadImages: imageFingerprint(order.cadImages ?? []),
  }))
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

export async function registerDesignDevOrderRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/labor-fee-confirmations/design-dev-orders', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (!hasLaborWorkspaceAccess(roles) || !canCreateDesignDevOrders(roles)
      || !await hasPolicyAction(pool, session, 'labor', 'labor.design_dev_order.create')) {
      return reply.code(403).send({ error: 'design_dev_order_forbidden' })
    }
    const allowedOrigins = allowedExcelProductionOrderOrigins(roles)
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })
    let idempotencyKey: string | null
    try {
      idempotencyKey = readIdempotencyKey(request.headers['idempotency-key'])
    } catch {
      return reply.code(400).send({ error: 'design_dev_order_idempotency_key_invalid' })
    }
    let orders: OrderInput[] = []
    let ordersFieldSeen = false
    const images = new Map<string, BaseImage>()
    let imageBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'orders') {
          if (ordersFieldSeen) return reply.code(400).send({ error: 'design_dev_orders_invalid' })
          ordersFieldSeen = true
          const parsed = parseDesignDevOrdersInput(part.value)
          if (!parsed) return reply.code(400).send({ error: 'design_dev_orders_invalid' })
          orders = parsed
        } else if (part.type === 'file') {
          if (!part.mimetype.startsWith('image/')) return reply.code(415).send({ error: 'image_type_invalid' })
          const buffer = await part.toBuffer()
          imageBytes += buffer.byteLength
          if (imageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large' })
          if (images.size >= MAX_IMAGE_UPLOAD_FILES) return reply.code(400).send({ error: 'image_too_many' })
          images.set(part.fieldname, { filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      const limit = multipartLimitError(error)
      if (limit === 'image_too_large') return reply.code(413).send({ error: limit })
      if (limit === 'image_too_many') return reply.code(400).send({ error: limit })
      throw error
    }
    if (!orders.length) return reply.code(400).send({ error: 'design_dev_orders_invalid' })
    if (orders.some((order) => !allowedOrigins.includes(order.origin))) {
      return reply.code(403).send({ error: 'design_dev_order_origin_forbidden' })
    }
    const normalized: PreparedOrder[] = orders.map((order) => ({
      ...order,
      images: order.imageFields.map((field) => images.get(field)).filter((item): item is BaseImage => Boolean(item)),
      packagingImages: order.packagingImageFields.map((field) => images.get(field)).filter((item): item is BaseImage => Boolean(item)),
      cadImages: order.cadImageFields.map((field) => images.get(field)).filter((item): item is BaseImage => Boolean(item)),
    }))
    if (normalized.some((order) => (
      order.images.length > MAX_IMAGES_PER_ORDER
      || order.packagingImages.length > MAX_IMAGES_PER_ORDER
      || order.cadImages.length > MAX_IMAGES_PER_ORDER
    ))) {
      return reply.code(400).send({ error: 'design_dev_order_images_required' })
    }
    if (normalized.some((order) => order.origin === 'design_dev' && order.images.length === 0 && order.packagingImages.length === 0)) {
      return reply.code(400).send({ error: 'design_dev_order_images_required' })
    }
    try {
      const fingerprint = designDevOrderFingerprint(normalized)
      return await createLocalLaborEntries(
        pool,
        config,
        session,
        normalized,
        request,
        idempotencyKey ? { key: idempotencyKey, fingerprint } : undefined,
      )
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode ?? 500
      const code = error instanceof Error ? error.message : 'design_dev_order_create_failed'
      if (code === 'design_dev_order_idempotency_key_reused' || code === 'design_dev_order_idempotency_in_progress') {
        return reply.code(409).send({ error: code })
      }
      const supplierName = typeof (error as { supplierName?: unknown }).supplierName === 'string'
        ? (error as { supplierName: string }).supplierName
        : undefined
      request.log.error({ err: error }, 'Local labor entry creation failed')
      return reply.code(status).send({
        error: code === 'design_dev_order_quantity_invalid'
          || code === 'design_dev_order_unit_price_invalid'
          || code === 'design_dev_order_casting_weight_invalid'
          || code === 'design_dev_supplier_not_in_roster'
          || code === 'design_dev_order_forbidden'
          ? code
          : 'design_dev_order_create_failed',
        ...(supplierName ? { supplier: supplierName } : {}),
        requestId: request.id,
      })
    }
  })
}
