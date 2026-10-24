import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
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
import { parseQuoterProductionRequirements } from './design-dev-inbound.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { enqueueJob } from './job-enqueue.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess } from './labor-workspace-access.js'
import type { BaseImage } from './feishu-base.js'
import { listSupplierRosterNames } from './purchaser-users.js'
import { STYLE_OPTIONS } from '../../shared/quote-product-options.js'

const MAX_ORDERS = 100
const MAX_IMAGES_PER_ORDER = 10
const MAX_ORDERS_JSON_CHARS = 500_000

const imageFieldList = z.array(z.string().trim().min(1).max(120)).max(MAX_IMAGES_PER_ORDER)

const orderInputSchema = z.object({
  origin: z.enum(['design_dev', 'quoter']).default('design_dev'),
  sku: z.string().trim().min(1).max(200),
  style: z.union([z.enum(STYLE_OPTIONS), z.literal('')]).optional().default(''),
  productionRequirements: z.string().trim().max(8_000).optional().default(''),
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
  if (order.origin === 'design_dev' && order.imageFields.length < 1 && order.packagingImageFields.length < 1) {
    ctx.addIssue({ code: 'custom', message: 'images_required', path: ['imageFields'] })
  }
})

const ordersInputSchema = z.array(orderInputSchema).min(1).max(MAX_ORDERS)

type OrderInput = z.infer<typeof orderInputSchema>
type SessionUser = NonNullable<Awaited<ReturnType<typeof getSessionUser>>>
type PreparedOrder = OrderInput & { images: BaseImage[]; packagingImages: BaseImage[]; cadImages: BaseImage[] }

export async function assertDesignDevSuppliersInRoster(
  pool: Pick<Pool, 'query'>,
  orders: Array<Pick<OrderInput, 'origin' | 'supplier'>>,
) {
  const suppliers = [...new Set(orders
    .filter((order) => order.origin === 'design_dev' || order.origin === 'quoter')
    .map((order) => order.supplier.trim())
    .filter(Boolean))]
  if (!suppliers.length) return
  const roster = new Set(await listSupplierRosterNames(pool))
  const missing = suppliers.find((supplier) => !roster.has(supplier))
  if (missing) {
    throw Object.assign(new Error('design_dev_supplier_not_in_roster'), {
      statusCode: 400,
      supplierName: missing,
    })
  }
}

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

function optionalNumber(value: string, code: string) {
  if (!value) return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) throw Object.assign(new Error(code), { statusCode: 400 })
  return number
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
    style?: string
    productionRequirements: string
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
    sku: order.sku,
    style: order.style ?? '',
    productionRequirements: order.productionRequirements,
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

async function persistOrderImages(
  client: { query: Pool['query'] },
  config: AppConfig,
  orderId: string,
  files: BaseImage[],
  writtenPaths: string[],
) {
  const images: Array<Record<string, unknown>> = []
  for (const file of files) {
    const assetId = crypto.randomUUID()
    const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'image.png'
    const storagePath = path.posix.join('production-order-assets', orderId, `${assetId}-${safeName}`)
    const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
    await fs.mkdir(path.dirname(absolutePath), { recursive: true })
    await fs.writeFile(absolutePath, file.buffer)
    writtenPaths.push(absolutePath)
    await client.query(
      `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
       VALUES ($1, $2, $3, $4, $5, $6, 'production_order')`,
      [assetId, storagePath, file.filename, file.mimetype, file.buffer.byteLength, crypto.createHash('sha256').update(file.buffer).digest('hex')],
    )
    images.push({ asset_id: assetId, name: file.filename, content_type: file.mimetype })
  }
  return images
}

async function loadExistingOrders(client: { query: Pool['query'] }, orderIds: string[]) {
  if (!orderIds.length) return []
  const result = await client.query<{ id: string; status: string; sync_status: string }>(
    'SELECT id, status, sync_status FROM production_orders WHERE id = ANY($1::uuid[]) ORDER BY created_at',
    [orderIds],
  )
  return result.rows.map((row) => ({ orderId: row.id, status: row.status, syncStatus: row.sync_status }))
}

async function createDesignDevOrders(
  pool: Pool,
  config: AppConfig,
  session: SessionUser,
  orders: PreparedOrder[],
  idempotency?: { key: string; fingerprint: string },
) {
  if (!session.userId) throw Object.assign(new Error('design_dev_order_create_failed'), { statusCode: 500 })
  const client = await pool.connect()
  const writtenPaths: string[] = []
  try {
    await client.query('BEGIN')
    if (idempotency) {
      const claimed = await client.query<{ owner_union_id: string; request_fingerprint: string; order_ids: string[] }>(
        `INSERT INTO design_dev_order_requests (idempotency_key, owner_union_id, request_fingerprint)
         VALUES ($1, $2, $3)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING owner_union_id, request_fingerprint, order_ids`,
        [idempotency.key, session.unionId, idempotency.fingerprint],
      )
      const inserted = Boolean(claimed.rows[0])
      const existing = claimed.rows[0] ?? (await client.query<{ owner_union_id: string; request_fingerprint: string; order_ids: string[] }>(
        `SELECT owner_union_id, request_fingerprint, order_ids
           FROM design_dev_order_requests
          WHERE idempotency_key = $1
          FOR UPDATE`,
        [idempotency.key],
      )).rows[0]
      if (!existing) throw new Error('design_dev_order_idempotency_claim_missing')
      if (existing.owner_union_id !== session.unionId || existing.request_fingerprint !== idempotency.fingerprint) {
        throw Object.assign(new Error('design_dev_order_idempotency_key_reused'), { statusCode: 409 })
      }
      if (existing.order_ids?.length) {
        const records = await loadExistingOrders(client, existing.order_ids)
        await client.query('COMMIT')
        return { created: records.length, records }
      }
      if (!inserted) throw Object.assign(new Error('design_dev_order_idempotency_in_progress'), { statusCode: 409 })
    }

    await assertDesignDevSuppliersInRoster(client, orders)

    const records: Array<{ orderId: string; status: string; syncStatus: string }> = []
    for (const order of orders) {
      const orderId = crypto.randomUUID()
      const productImages = await persistOrderImages(client, config, orderId, order.images, writtenPaths)
      const packagingImages = await persistOrderImages(client, config, orderId, order.packagingImages, writtenPaths)
      const cadImages = await persistOrderImages(client, config, orderId, order.cadImages, writtenPaths)
      const parsedRequirements = order.origin === 'quoter' ? parseQuoterProductionRequirements(order.productionRequirements) : { material: '', style: '' }
      const castingWeight = optionalNumber(order.castingWeight, 'design_dev_order_casting_weight_invalid')
      const payload = {
        origin: order.origin,
        salespersonUnionId: session.unionId,
        handlerId: session.unionId,
        sku: order.sku,
        productionRequirements: order.productionRequirements,
        supplier: order.supplier,
        orderQuantity: optionalNumber(order.orderQuantity, 'design_dev_order_quantity_invalid'),
        unitPrice: optionalNumber(order.unitPrice, 'design_dev_order_unit_price_invalid'),
        remark: order.remark,
        gramWeight: order.gramWeight,
        castingWeight: castingWeight == null ? '' : String(castingWeight),
        material: parsedRequirements.material || undefined,
        style: order.style || parsedRequirements.style || undefined,
        productImages: productImages.length ? productImages : cadImages,
        packagingImages,
        cadImages,
        quoterAssigned: false,
      }
      await client.query(
        `INSERT INTO production_orders (
            id, quote_id, quote_version, created_by, handler_union_id, payload,
            create_method, salesperson_union_id, sku, order_type, workflow_status
          ) VALUES ($1, NULL, NULL, $2, $3, $4, 'excel', $3, $5, NULL, '工费确认中')`,
        [orderId, session.userId, session.unionId, payload, typeof payload.sku === 'string' ? payload.sku : null],
      )
      await client.query(
        `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, $3, 'production_order.create', 'production_order', $4, '{}'::jsonb, $5, 'web')`,
        [crypto.randomUUID(), session.userId, session.actingAsRole ?? null, orderId, payload],
      )
      const outbox = await client.query<{ id: string }>(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ('feishu.production_order.create', 'production_order', $1, $2, $3) RETURNING id`,
        [orderId, { orderId }, `feishu.production_order.create:${orderId}`],
      )
      await enqueueJob(client, 'feishu.production_order.create', { orderId, outboxId: outbox.rows[0]?.id })
      records.push({ orderId, status: 'created', syncStatus: 'pending' })
    }
    if (idempotency) {
      await client.query(
        'UPDATE design_dev_order_requests SET order_ids = $2 WHERE idempotency_key = $1',
        [idempotency.key, records.map((item) => item.orderId)],
      )
    }
    await client.query('COMMIT')
    return { created: records.length, records }
  } catch (error) {
    await client.query('ROLLBACK')
    await Promise.all(writtenPaths.map(async (filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  } finally {
    client.release()
  }
}

export async function registerDesignDevOrderRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/labor-fee-confirmations/design-dev-orders', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (session.grayEnabled) return reply.code(409).send({ error: 'production_order_use_workspace' })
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
      return await createDesignDevOrders(
        pool,
        config,
        session,
        normalized,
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
      request.log.error({ err: error }, 'Design-dev production order creation failed')
      return reply.code(status).send({
        error: code === 'design_dev_order_quantity_invalid'
          || code === 'design_dev_order_unit_price_invalid'
          || code === 'design_dev_order_casting_weight_invalid'
          || code === 'design_dev_supplier_not_in_roster'
          ? code
          : 'design_dev_order_create_failed',
        ...(supplierName ? { supplier: supplierName } : {}),
        requestId: request.id,
      })
    }
  })
}
