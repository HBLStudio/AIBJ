import { productionHandlerEligibilitySql } from './production-handler-eligibility.js'
import { productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { productionCreationInputSchema } from '../../shared/production-creation-input.js'
import { multipartLimitError } from '../../shared/upload-limits.js'
import { canCreateProductionOrder, getProductionWorkspaceRoles } from './production-order-access.js'
import { getPolicyRoles } from './permission-policies.js'
import { notifyProductionCreated } from './production-order-notifications.js'
import { convertSalePriceToRmb } from '../../shared/currencies.js'
import { getSaleExchangeRate } from './exchange-rates.js'
import { productionCreationAttachmentSlots, productionWorkspaceCreationRoles } from '../../shared/production-creation-role.js'
import { ensureLocalLaborRecord } from './local-labor-record.js'
import { findSupplierRoster } from './purchaser-users.js'
import { initializeCreationLaborData } from './production-creation-labor.js'
import { readBoundedProductionAttachment } from './production-upload-buffer.js'


const MAX_ORDER_ATTACHMENT_TOTAL_BYTES = 16 * 1024 * 1024
const MAX_ORDER_IMAGE_COUNT = 10

function optionalNumber(value: string) {
  return value ? Number(value) : null
}

export async function registerProductionManualCreateRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/production-workspace', async (request, reply) => {
    let session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!session.grayEnabled) return reply.code(423).send({ error: 'production_gray_required' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    const createRoles = await getPolicyRoles(pool, session, ['production'], 'production.order.create', [...roles])
    if (!canCreateProductionOrder(roles) || !createRoles.size) {
      return reply.code(403).send({ error: 'production_order_manual_sales_only' })
    }
    let rawInput: unknown = request.body ?? {}
    const inputError = (error: string, status = 400, field?: string) => {
      request.log.warn({ error, field }, 'Manual production order input rejected')
      return reply.code(status).send({ error, field, requestId: request.id })
    }
    type Slot = 'productImages' | 'customerLogos' | 'dxfFiles' | 'packagingImages' | 'cadImages'
    const uploadedFiles: Array<{ slot: Slot; filename: string; mimetype: string; buffer: Buffer }> = []
    if (request.isMultipart()) {
      let totalBytes = 0
      let payloadSeen = false
      try {
        for await (const part of request.parts({ limits: { fileSize: Infinity } })) {
          if (part.type === 'field' && part.fieldname === 'payload') {
            if (payloadSeen || part.valueTruncated) return inputError('production_order_payload_invalid')
            payloadSeen = true
            try { rawInput = JSON.parse(String(part.value ?? '{}')) } catch { return inputError('production_order_payload_invalid') }
          } else if (part.type === 'file') {
            const slot = part.fieldname
            if (!['productImages', 'customerLogos', 'dxfFiles', 'packagingImages', 'cadImages'].includes(slot)) return reply.code(400).send({ error: 'production_order_attachment_invalid' })
            if (uploadedFiles.filter((file) => file.slot === slot).length >= MAX_ORDER_IMAGE_COUNT) return reply.code(413).send({ error: 'too_many_production_order_attachments' })
            if (slot !== 'dxfFiles' && !part.mimetype.startsWith('image/')) return reply.code(415).send({ error: 'production_order_image_type_invalid' })
            const buffer = slot === 'productImages' ? await part.toBuffer()
              : await readBoundedProductionAttachment(part.file, MAX_ORDER_ATTACHMENT_TOTAL_BYTES - totalBytes)
            if (slot !== 'productImages') totalBytes += buffer.byteLength
            uploadedFiles.push({ slot: slot as Slot, filename: part.filename || 'attachment.bin', mimetype: part.mimetype, buffer })
          }
        }
        if (!payloadSeen) return inputError('production_order_payload_invalid')
      } catch (error) {
        if (error instanceof Error && error.message === 'production_order_attachments_too_large') return inputError(error.message, 413)
        const limit = multipartLimitError(error)
        if (limit === 'image_too_large') return inputError('production_order_attachment_too_large', 413)
        if (limit === 'image_too_many') return inputError('too_many_production_order_attachments', 413)
        request.log.warn({ err: error }, 'Manual production order multipart read failed')
        return inputError('production_order_upload_invalid')
      }
    }
    const rawObject = rawInput && typeof rawInput === 'object' ? rawInput as Record<string, unknown> : {}
    const creationRoles = productionWorkspaceCreationRoles(roles, createRoles)
    const creationRole = creationRoles.includes(rawObject.creationRole as 'sales') ? 'sales' : rawObject.creationRole === undefined && creationRoles.length === 1 ? 'sales' : null
    if (!creationRole) return inputError('production_order_creation_role_invalid', 403, 'creationRole')
    const laborEntryRole = creationRole === 'sales' ? null : creationRole
    if (uploadedFiles.some(({ slot }) => !(productionCreationAttachmentSlots[creationRole] as readonly string[]).includes(slot))) return inputError('production_order_identity_attachment_invalid')
    const parsed = productionCreationInputSchema.safeParse({ ...rawObject, creationRole })
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return inputError(issue.path.length ? issue.message : 'production_order_payload_invalid', 400, issue.path[0]?.toString())
    }
    if (!uploadedFiles.some((file) => file.slot === 'productImages')) return reply.code(400).send({ error: 'production_order_product_image_required' })
    let supplier: Awaited<ReturnType<typeof findSupplierRoster>> = null
    try {
      if (parsed.data.supplier) {
        supplier = await findSupplierRoster(pool, parsed.data.supplier)
        if (!supplier) return inputError('production_order_supplier_invalid')
        if (!supplier.purchaserUnionId) return inputError('production_order_purchaser_missing')
      }
    } catch (error) {
      request.log.error({ err: error }, 'Production creation supplier lookup failed')
      return reply.code(503).send({ error: 'production_order_supplier_lookup_failed', requestId: request.id })
    }
    const orderQuantity = Number(parsed.data.orderQuantity)
    const salePrice = optionalNumber(parsed.data.salePrice)
    const createdAt = new Date()
    let saleRate: Awaited<ReturnType<typeof getSaleExchangeRate>> | null = null
    try { if (salePrice !== null) saleRate = await getSaleExchangeRate(pool, parsed.data.saleCurrency, createdAt) }
    catch (error) {
      if (error instanceof Error && error.message === 'production_order_exchange_rate_missing') return inputError(error.message)
      request.log.error({ err: error }, 'Manual production order exchange rate lookup failed')
      return reply.code(503).send({ error: 'production_order_exchange_rate_unavailable', requestId: request.id })
    }
    const idempotencyKey = request.headers['idempotency-key']
    if (idempotencyKey !== undefined && (Array.isArray(idempotencyKey) || !/^[-A-Za-z0-9._:]{1,200}$/.test(idempotencyKey.trim()))) return reply.code(400).send({ error: 'production_order_idempotency_key_invalid' })
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ input: parsed.data, files: uploadedFiles.map((file) => ({ slot: file.slot, filename: file.filename, sha256: crypto.createHash('sha256').update(file.buffer).digest('hex') })) })).digest('hex')
    const handler = parsed.data.handlerId ? await pool.query(
      `SELECT 1 FROM users u
        WHERE u.feishu_union_id = $1 AND ${productionHandlerEligibilitySql('$2')} LIMIT 1`,
      [parsed.data.handlerId, session.unionId],
    ) : null
    if (parsed.data.handlerId && !handler?.rows[0]) return reply.code(400).send({ error: 'production_order_handler_invalid' })
    const orderId = crypto.randomUUID()
    const writtenPaths: string[] = []
    const uploadedMeta: Record<Slot, Array<Record<string, unknown>>> = { productImages: [], customerLogos: [], dxfFiles: [], packagingImages: [], cadImages: [] }
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const authorizeCurrent = async () => {
        const current = await getSessionUser(request, config, client)
        if (!current || current.userId !== session!.userId || !current.grayEnabled) throw Object.assign(new Error('production_order_manual_sales_only'), { statusCode: 403 })
        const authorizationPool = client as unknown as Pool
        const currentRoles = await getProductionWorkspaceRoles(authorizationPool, current)
        const currentCreateRoles = await getPolicyRoles(authorizationPool, current, ['production'], 'production.order.create', [...currentRoles])
        if (!canCreateProductionOrder(currentRoles) || !productionWorkspaceCreationRoles(currentRoles, currentCreateRoles).includes(creationRole)) {
          throw Object.assign(new Error('production_order_manual_sales_only'), { statusCode: 403 })
        }
        session = current
      }
      await authorizeCurrent()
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
            await authorizeCurrent()
            await client.query('COMMIT')
            return reply.code(201).send({ orderId: prior.order_ids[0], status: 'created', syncStatus: 'synced', replayed: true })
          }
          throw Object.assign(new Error('production_order_idempotency_in_progress'), { statusCode: 409 })
        }
      }
      await authorizeCurrent()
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
        creationRole,
        supplier: parsed.data.supplier,
        supplierUnitPrice: optionalNumber(parsed.data.supplierUnitPrice),
        confirmedLaborFee: optionalNumber(parsed.data.confirmedLaborFee),
        supplierNote: parsed.data.supplierNote,
        importedTotal: parsed.data.importedTotal,
        gramWeight: parsed.data.gramWeight,
        castingWeight: parsed.data.castingWeight,
        purchaserUnionId: supplier?.purchaserUnionId ?? null,
        purchaserName: supplier?.purchaserName ?? null,
        ...(laborEntryRole ? { workflowEntry: 'labor', creationRole: laborEntryRole, quoterUnionId: session.unionId } : {}),
        handlerId: parsed.data.handlerId || null,
        mabangOrder: parsed.data.mabangOrder,
        sku: parsed.data.sku,
        material: parsed.data.material,
        style: parsed.data.style,
        productionRequirements: parsed.data.productionRequirements,
        orderType: [parsed.data.orderType],
        needsCadConfirmation: parsed.data.needsCadConfirmation,
        needsProductImages: parsed.data.needsProductImages,
        needsMold: parsed.data.needsMold,
        urgency: parsed.data.urgency,
        orderQuantity,
        expectedQuantity: optionalNumber(parsed.data.expectedQuantity),
        salePrice,
        saleCurrency: parsed.data.saleCurrency,
        saleExchangeRate: saleRate?.rateToRmb ?? null,
        saleExchangeRateMonth: saleRate?.month ?? null,
        salePriceRmb: saleRate ? convertSalePriceToRmb(salePrice!, saleRate.rateToRmb) : null,
        customerVersionFee: optionalNumber(parsed.data.customerVersionFee),
        quoteDetails: parsed.data.quoteDetails,
        remark: parsed.data.remark,
        productImages: uploadedMeta.productImages,
        customerLogos: uploadedMeta.customerLogos,
        dxfFiles: uploadedMeta.dxfFiles,
        packagingImages: uploadedMeta.packagingImages,
        cadImages: uploadedMeta.cadImages,
      }
      const workflowStatus = laborEntryRole ? '工费确认中' : parsed.data.handlerId
        ? parsed.data.orderType === '串珠款'
          ? '待跟单填写SKU'
          : productionSameOwnerSupplierStep('待指派跟单员', session.unionId, parsed.data.handlerId) || !parsed.data.needsCadConfirmation ? '待确认供应商' : '待提交CAD'
        : '待指派跟单员'
      await client.query(
        `INSERT INTO production_orders (
            id, quote_id, created_by, handler_union_id, payload, create_method, salesperson_union_id, sku, order_type, workflow_status, sync_status
        ) VALUES ($1, NULL, $2, $3, $4, 'manual', $5, $6, $7, $8, 'synced')`,
        [orderId, session.userId, parsed.data.handlerId || null, payload, session.unionId, parsed.data.sku, parsed.data.orderType, workflowStatus],
      )
      if (laborEntryRole) {
        const labor = await ensureLocalLaborRecord(client, {
          order: { id: orderId, sku: parsed.data.sku, orderType: parsed.data.orderType, handlerUnionId: parsed.data.handlerId || null, salespersonUnionId: session.unionId, payload },
          supplierName: parsed.data.supplier,
          quoterUnionId: session.unionId,
          purchaserUnionId: supplier?.purchaserUnionId ?? null,
          purchaserName: supplier?.purchaserName ?? null,
          needLaborConfirmation: true,
        })
        await initializeCreationLaborData(client, labor.laborId, { ...parsed.data, creatorUnionId: session.unionId })
      }
      await client.query(
        `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, 'production_order.create_manual', 'production_order', $3, '{}'::jsonb, $4, 'web')`,
        [session.userId, session.actingAsRole ?? null, orderId, { createMethod: 'manual', sku: parsed.data.sku, assignmentCompleted: Boolean(!laborEntryRole && parsed.data.handlerId), ...(laborEntryRole ? { workflowEntry: 'labor', creationRole: laborEntryRole } : {}) }],
      )
      if (idempotencyKey) await client.query('UPDATE manual_production_order_import_requests SET order_ids = $2 WHERE idempotency_key = $1', [idempotencyKey.trim(), [orderId]])
      await authorizeCurrent()
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      await Promise.all(writtenPaths.map(async (filePath) => fs.unlink(filePath).catch(() => undefined)))
      request.log.error({ err: error }, 'Manual production order creation failed')
      const statusCode = error && typeof error === 'object' && 'statusCode' in error ? Number((error as { statusCode: unknown }).statusCode) : 500
      if (statusCode === 409 || statusCode === 403) return reply.code(statusCode).send({ error: (error as Error).message })
      return reply.code(500).send({ error: 'production_order_create_failed' })
    } finally {
      client.release()
    }
    await notifyProductionCreated(pool, config, { orderId, actorUnionId: session.unionId })
    return reply.code(201).send({ orderId, status: 'created', syncStatus: 'synced' })
  })
}
