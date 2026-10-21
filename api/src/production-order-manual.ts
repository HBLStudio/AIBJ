import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { exclusiveOrderType, isProductionUrgency } from '../../shared/production-order-workflow.js'
import { canCreateProductionOrder, getProductionWorkspaceRoles } from './production-order-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { notifyProductionCreated } from './production-order-notifications.js'
import { productionHasAttachment } from './production-order-fields.js'


const MAX_ORDER_ATTACHMENT_TOTAL_BYTES = 16 * 1024 * 1024
const MAX_ORDER_IMAGE_COUNT = 10

const manualSchema = z.object({
  handlerId: z.string().trim().max(200).optional().default(''),
  sku: z.string().trim().min(1).max(200),
  productionRequirements: z.string().trim().min(1).max(8_000),
  orderType: z.enum(['样品', '大货']),
  urgency: z.enum(['紧急', '正常交期']),
  orderQuantity: z.string().trim().min(1).max(40),
  expectedQuantity: z.string().trim().max(40).optional().default(''),
  mabangOrder: z.string().trim().max(200).optional().default(''),
  salePrice: z.string().trim().max(40).optional().default(''),
  customerVersionFee: z.string().trim().max(40).optional().default(''),
  quoteDetails: z.string().trim().max(20_000).optional().default(''),
  remark: z.string().trim().max(8_000).optional().default(''),
})
function optionalNumber(value: string) {
  if (!value) return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) throw Object.assign(new Error('production_order_number_invalid'), { statusCode: 400 })
  return number
}

export async function registerProductionManualCreateRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/production-workspace', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!session.grayEnabled) return reply.code(423).send({ error: 'production_gray_required' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!canCreateProductionOrder(roles) || !await hasPolicyAction(pool, session, 'production', 'production.order.create')) {
      return reply.code(403).send({ error: 'production_order_manual_sales_only' })
    }
    let rawInput: unknown = request.body ?? {}
    const uploadedFiles: Array<{ slot: 'productImages' | 'customerLogos' | 'dxfFiles'; filename: string; mimetype: string; buffer: Buffer }> = []
    if (request.isMultipart()) {
      let totalBytes = 0
      try {
        for await (const part of request.parts()) {
          if (part.type === 'field' && part.fieldname === 'payload') {
            try { rawInput = JSON.parse(String(part.value ?? '{}')) } catch { return reply.code(400).send({ error: 'production_order_input_invalid' }) }
          } else if (part.type === 'file') {
            const slot = part.fieldname
            if (slot !== 'productImages' && slot !== 'customerLogos' && slot !== 'dxfFiles') return reply.code(400).send({ error: 'production_order_attachment_invalid' })
            if (uploadedFiles.filter((file) => file.slot === slot).length >= MAX_ORDER_IMAGE_COUNT) return reply.code(413).send({ error: 'too_many_production_order_attachments' })
            if (slot !== 'dxfFiles' && !part.mimetype.startsWith('image/')) return reply.code(415).send({ error: 'production_order_image_type_invalid' })
            const buffer = await part.toBuffer()
            totalBytes += buffer.byteLength
            if (totalBytes > MAX_ORDER_ATTACHMENT_TOTAL_BYTES) return reply.code(413).send({ error: 'production_order_attachments_too_large' })
            uploadedFiles.push({ slot, filename: part.filename || 'attachment.bin', mimetype: part.mimetype, buffer })
          }
        }
      } catch {
        return reply.code(400).send({ error: 'production_order_input_invalid' })
      }
    }
    const parsed = manualSchema.safeParse(rawInput)
    if (!parsed.success) return reply.code(400).send({ error: 'production_order_input_invalid' })
    if (!uploadedFiles.some((file) => file.slot === 'productImages')) return reply.code(400).send({ error: 'production_order_product_image_required' })
    if (!isProductionUrgency(parsed.data.urgency) || !exclusiveOrderType(parsed.data.orderType)) {
      return reply.code(400).send({ error: 'production_order_input_invalid' })
    }
    const orderQuantity = optionalNumber(parsed.data.orderQuantity)
    if (orderQuantity == null) return reply.code(400).send({ error: 'production_order_number_invalid' })
    const idempotencyKey = request.headers['idempotency-key']
    if (idempotencyKey !== undefined && (Array.isArray(idempotencyKey) || !/^[-A-Za-z0-9._:]{1,200}$/.test(idempotencyKey.trim()))) return reply.code(400).send({ error: 'production_order_idempotency_key_invalid' })
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ input: parsed.data, files: uploadedFiles.map((file) => ({ slot: file.slot, filename: file.filename, sha256: crypto.createHash('sha256').update(file.buffer).digest('hex') })) })).digest('hex')
    const handler = parsed.data.handlerId ? await pool.query(
      `SELECT 1 FROM users u JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'order_follower'
       WHERE u.feishu_union_id = $1 AND u.is_active = true LIMIT 1`,
      [parsed.data.handlerId],
    ) : null
    if (parsed.data.handlerId && !handler?.rows[0]) return reply.code(400).send({ error: 'production_order_handler_invalid' })
    const orderId = crypto.randomUUID()
    const writtenPaths: string[] = []
    const uploadedMeta: Record<'productImages' | 'customerLogos' | 'dxfFiles', Array<Record<string, unknown>>> = { productImages: [], customerLogos: [], dxfFiles: [] }
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      if (idempotencyKey) {
        const key = idempotencyKey.trim()
        const claimed = await client.query<{ order_ids: string[]; request_fingerprint: string; owner_union_id: string }>(
          `INSERT INTO manual_production_order_import_requests (idempotency_key, owner_union_id, request_fingerprint)
           VALUES ($1, $2, $3) ON CONFLICT (idempotency_key) DO NOTHING RETURNING order_ids, request_fingerprint, owner_union_id`,
          [key, session.unionId, fingerprint],
        )
        if (!claimed.rows[0]) {
          const existing = await client.query<{ order_ids: string[]; request_fingerprint: string; owner_union_id: string }>(
            'SELECT order_ids, request_fingerprint, owner_union_id FROM manual_production_order_import_requests WHERE idempotency_key = $1 FOR UPDATE', [key],
          )
          const prior = existing.rows[0]
          if (!prior || prior.owner_union_id !== session.unionId || prior.request_fingerprint !== fingerprint) throw Object.assign(new Error('production_order_idempotency_key_reused'), { statusCode: 409 })
          if (prior.order_ids?.[0]) {
            await client.query('COMMIT')
            return reply.code(201).send({ orderId: prior.order_ids[0], status: 'created', syncStatus: 'synced', replayed: true })
          }
          throw Object.assign(new Error('production_order_idempotency_in_progress'), { statusCode: 409 })
        }
      }
      for (const file of uploadedFiles) {
        const assetId = crypto.randomUUID()
        const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'attachment.bin'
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
        uploadedMeta[file.slot].push({ asset_id: assetId, name: file.filename, content_type: file.mimetype })
      }
      const payload = {
        origin: 'test',
        productionFlow: 'local',
        handlerId: parsed.data.handlerId || null,
        mabangOrder: parsed.data.mabangOrder,
        sku: parsed.data.sku,
        productionRequirements: parsed.data.productionRequirements,
        orderType: [parsed.data.orderType],
        urgency: parsed.data.urgency,
        orderQuantity,
        expectedQuantity: optionalNumber(parsed.data.expectedQuantity),
        salePrice: optionalNumber(parsed.data.salePrice),
        customerVersionFee: optionalNumber(parsed.data.customerVersionFee),
        quoteDetails: parsed.data.quoteDetails,
        remark: parsed.data.remark,
        productImages: uploadedMeta.productImages,
        customerLogos: uploadedMeta.customerLogos,
        dxfFiles: uploadedMeta.dxfFiles,
      }
      const workflowStatus = parsed.data.handlerId
        ? productionHasAttachment(payload, 'cadImages', 'CAD图') ? '待提交CAD' : '待确认供应商'
        : '待指派跟单员'
      await client.query(
        `INSERT INTO production_orders (
            id, quote_id, created_by, handler_union_id, payload, create_method, salesperson_union_id, sku, order_type, workflow_status, sync_status
        ) VALUES ($1, NULL, $2, $3, $4, 'manual', $5, $6, $7, $8, 'synced')`,
        [orderId, session.userId, parsed.data.handlerId || null, payload, session.unionId, parsed.data.sku, parsed.data.orderType, workflowStatus],
      )
      await client.query(
        `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, 'production_order.create_manual', 'production_order', $3, '{}'::jsonb, $4, 'web')`,
        [session.userId, session.actingAsRole ?? null, orderId, { createMethod: 'manual', sku: parsed.data.sku }],
      )
      if (idempotencyKey) await client.query('UPDATE manual_production_order_import_requests SET order_ids = $2 WHERE idempotency_key = $1', [idempotencyKey.trim(), [orderId]])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      await Promise.all(writtenPaths.map(async (filePath) => fs.unlink(filePath).catch(() => undefined)))
      request.log.error({ err: error }, 'Manual production order creation failed')
      const statusCode = error && typeof error === 'object' && 'statusCode' in error ? Number((error as { statusCode: unknown }).statusCode) : 500
      if (statusCode === 409) return reply.code(409).send({ error: (error as Error).message })
      return reply.code(500).send({ error: 'production_order_create_failed' })
    } finally {
      client.release()
    }
    await notifyProductionCreated(pool, config, { orderId, actorUnionId: session.unionId })
    return reply.code(201).send({ orderId, status: 'created', syncStatus: 'synced' })
  })
}
