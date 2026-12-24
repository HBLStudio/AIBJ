import { productionHandlerEligibilitySql } from './production-handler-eligibility.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import crypto from 'node:crypto'
import { getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import { testRecordAccessibleSql } from './test-record-scope.js'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { mapWithConcurrency } from './async-map.js'
import { getSessionUser } from './feishu-auth.js'
import { enqueueJob } from './job-enqueue.js'
import { notifyProductionCreated } from './production-order-notifications.js'
import type { OrderInput, QuoteOrderMetrics } from './production-order-quote-fields.js'
import { buildProductionOrderQuoteDetails, MAX_ORDER_IMAGE_COUNT, orderSchema, productionOrderQuoteCadImages, quoteOrderFieldsSchema, resolveProductionOrderTextFields } from './production-order-quote-fields.js'
import { getQuoteScope, quoteBelongsToSalesScope } from './quote-access.js'
import { getQuoteByIdOrFeishu } from './quote-store.js'
import { selectProductionOrderQuoteImages } from './production-order-source-images.js'
export { selectProductionOrderQuoteImages } from './production-order-source-images.js'
import { convertSalePriceToRmb } from '../../shared/currencies.js'
import { getSaleExchangeRate } from './exchange-rates.js'
import { productionQuoteCreatorMode, productionQuoteDesignDefaults } from './production-quote-design-defaults.js'
import { syncProductionFinalCad } from './production-final-cad.js'
export { buildProductionOrderQuoteDetails, resolveProductionOrderTextFields } from './production-order-quote-fields.js'

const MAX_ORDER_ATTACHMENT_TOTAL_BYTES = 16 * 1024 * 1024
const PRODUCTION_ORDER_BATCH_CONCURRENCY = 3
type UploadedOrderFile = { slot: 'productImages' | 'customerLogos' | 'dxfFiles' | 'cadImages'; filename: string; mimetype: string; buffer: Buffer }

type ProductionOrderIdempotency = { key: string; fingerprint: string }

const batchSchema = z.object({
  recordIds: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
})

export function parseProductionOrderInput(value: unknown) {
  return orderSchema.safeParse(value)
}

export function parseProductionOrderBatchInput(value: unknown) {
  return batchSchema.safeParse(value)
}

export function readProductionOrderIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) return null
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw new Error('production_order_idempotency_key_invalid')
  return value.trim()
}

export function productionOrderFingerprint(input: OrderInput, files: Array<{ slot: UploadedOrderFile['slot']; filename: string; mimetype: string; buffer: Buffer }>) {
  const normalized = {
    input,
    files: files.map((file) => ({ slot: file.slot, filename: file.filename, mimetype: file.mimetype, sha256: crypto.createHash('sha256').update(file.buffer).digest('hex') })),
  }
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

function batchProductionOrderKey(key: string, recordId: string) {
  return `batch:${crypto.createHash('sha256').update(`${key}:${recordId}`).digest('hex')}`
}

export function uniqueProductionOrderRecordIds(recordIds: string[]) {
  return [...new Set(recordIds)]
}


function optionalNumber(value: string) {
  if (!value) return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) throw Object.assign(new Error('production_order_number_invalid'), { statusCode: 400 })
  return number
}

async function loadQuoteOrderMetrics(pool: Pool, quoteId: string): Promise<QuoteOrderMetrics> {
  const result = await pool.query<QuoteOrderMetrics>(
    `SELECT calculation.inputs AS "calculationInputs", calculation.result_amount AS "calculationResult",
            approved.approved_at AS "approvedAt", quoter.name AS "quoterName", note.body AS "quoterNote"
       FROM quotes q
       LEFT JOIN LATERAL (SELECT c.inputs, c.result_amount FROM quote_calculations c WHERE c.quote_id = q.id ORDER BY c.version DESC, c.created_at DESC, c.id DESC LIMIT 1) calculation ON true
       LEFT JOIN LATERAL (SELECT a.created_at AS approved_at FROM audit_logs a WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.approve' ORDER BY a.created_at DESC, a.id DESC LIMIT 1) approved ON true
       LEFT JOIN LATERAL (SELECT u.name FROM users u WHERE u.feishu_union_id = q.payload #>> '{fields,报价员,0,id}' OR u.name = q.payload #>> '{fields,报价员,0,name}' LIMIT 1) quoter ON true
       LEFT JOIN LATERAL (SELECT c.body FROM quote_comments c WHERE c.quote_id = q.id AND c.comment_type = 'quoter_note' AND c.withdrawn_at IS NULL ORDER BY c.created_at DESC, c.id DESC LIMIT 1) note ON true
      WHERE q.id = $1`, [quoteId],
  )
  return result.rows[0] ?? { calculationInputs: null, calculationResult: null, approvedAt: null, quoterName: null, quoterNote: null }
}

async function resolveQuote(pool: Pool, scope: Awaited<ReturnType<typeof getQuoteScope>>, recordId: string) {
  const quote = await getQuoteByIdOrFeishu(pool, recordId)
  if (!quote || (!scope.isSuperAdmin && !quoteBelongsToSalesScope(scope, quote))) throw Object.assign(new Error('quote_not_found'), { statusCode: 404 })
  if (quote.status !== 'approved') throw Object.assign(new Error('production_order_quote_not_approved'), { statusCode: 409 })
  return quote
}

async function createOne(pool: Pool, config: AppConfig, session: { userId: string | null; unionId: string; actingAsRole?: string | null }, recordId: string, input: OrderInput, request: FastifyRequest, uploadedFiles: UploadedOrderFile[] = [], idempotency?: ProductionOrderIdempotency) {
  const scope = await getQuoteScope(pool, session)
  const quote = await resolveQuote(pool, scope, recordId)
  const defaults = buildProductionOrderQuoteDetails(quote, await loadQuoteOrderMetrics(pool, quote.id))
  const selectedQuoteImages = selectProductionOrderQuoteImages(defaults.productImages, input.productImageKeepIds)
  if (selectedQuoteImages.error) throw Object.assign(new Error(selectedQuoteImages.error), { statusCode: 400 })
  if (selectedQuoteImages.images.length + input.productImages.length + uploadedFiles.filter((file) => file.slot === 'productImages').length > MAX_ORDER_IMAGE_COUNT) {
    throw Object.assign(new Error('production_order_too_many_product_images'), { statusCode: 400 })
  }
  const orderId = crypto.randomUUID()
  const writtenPaths: string[] = []
  const uploadedMeta: Record<UploadedOrderFile['slot'], Array<Record<string, unknown>>> = { productImages: [], customerLogos: [], dxfFiles: [], cadImages: [] }
  const textFields = resolveProductionOrderTextFields(input, defaults)
  const salePrice = optionalNumber(input.salePrice)
  const createdAt = new Date()
  const saleRate = salePrice === null ? null : await getSaleExchangeRate(pool, input.saleCurrency, createdAt)
  const payload = {
    mabangOrder: input.mabangOrder,
    sku: textFields.sku,
    style: defaults.style,
    material: defaults.material,
    productionRequirements: textFields.productionRequirements,
    orderType: [...new Set(input.orderType)],
    ...(!input.orderType.length ? { workflowChoicesDeferred: true } : {}),
    needsCadConfirmation: input.needsCadConfirmation,
      needsProductImages: input.needsProductImages,
    needsMold: input.needsMold,
    urgency: input.urgency,
    orderQuantity: optionalNumber(input.orderQuantity),
    expectedQuantity: optionalNumber(input.expectedQuantity),
    salePrice,
    saleCurrency: input.saleCurrency,
    saleExchangeRate: saleRate?.rateToRmb ?? null,
    saleExchangeRateMonth: saleRate?.month ?? null,
    salePriceRmb: saleRate ? convertSalePriceToRmb(salePrice!, saleRate.rateToRmb) : null,
    customerVersionFee: optionalNumber(input.customerVersionFee),
    quoteDetails: textFields.quoteDetails,
    remark: input.remark,
    productImages: [...selectedQuoteImages.images, ...input.productImages].slice(0, 10),
    customerLogos: input.customerLogos,
    dxfFiles: input.dxfFiles,
    quoteId: quote.id,
  }
  const client = await pool.connect()
  let createdResult: { orderId: string; quoteId: string; status: string; syncStatus: string } | null = null
  try {
    await client.query('BEGIN')
    const locked = await client.query<{ version: number; status: string; payload: unknown; owner_id: string | null }>(`SELECT version, status, payload, owner_id FROM quotes WHERE id = $1 AND deleted_at IS NULL AND ${testRecordAccessibleSql('quotes', session.unionId)} FOR UPDATE`, [quote.id])
    if (!locked.rows[0] || locked.rows[0].status !== 'approved') throw Object.assign(new Error('production_order_quote_not_approved'), { statusCode: 409 })
    const authorizeLocked = async () => {
      const currentSession = await getSessionUser(request, config, client)
      if (!currentSession || currentSession.userId !== session.userId) throw Object.assign(new Error('production_order_forbidden'), { statusCode: 403 })
      const currentScope = await getQuoteScope(client, currentSession)
      if (!currentScope.hasSalesRole && !currentScope.isSuperAdmin) throw Object.assign(new Error('production_order_forbidden'), { statusCode: 403 })
      if (!currentScope.isSuperAdmin && !quoteBelongsToSalesScope(currentScope, { ...quote, ...locked.rows[0] })) {
        throw Object.assign(new Error('quote_not_found'), { statusCode: 404 })
      }
      session = currentSession
    }
    await authorizeLocked()
    if (idempotency) {
      const claimed = await client.query<{ quote_id: string; owner_union_id: string; request_fingerprint: string; order_id: string | null }>(
        `INSERT INTO production_order_requests (idempotency_key, quote_id, owner_union_id, request_fingerprint)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING quote_id, owner_union_id, request_fingerprint, order_id`,
        [idempotency.key, quote.id, session.unionId, idempotency.fingerprint],
      )
      const inserted = Boolean(claimed.rows[0])
      const existing = claimed.rows[0] ?? (await client.query<{ quote_id: string; owner_union_id: string; request_fingerprint: string; order_id: string | null }>(
        `SELECT quote_id, owner_union_id, request_fingerprint, order_id
           FROM production_order_requests
          WHERE idempotency_key = $1
          FOR UPDATE`,
        [idempotency.key],
      )).rows[0]
      if (!existing) throw new Error('production_order_idempotency_claim_missing')
      if (existing.quote_id !== quote.id || existing.owner_union_id !== session.unionId || existing.request_fingerprint !== idempotency.fingerprint) throw new Error('production_order_idempotency_key_reused')
      if (existing.order_id) {
        await authorizeLocked()
        const existingOrder = await client.query<{ status: string; sync_status: string }>('SELECT status, sync_status FROM production_orders WHERE id = $1', [existing.order_id])
        if (!existingOrder.rows[0]) throw new Error('production_order_idempotency_order_missing')
        await client.query('COMMIT')
        return { orderId: existing.order_id, quoteId: quote.id, status: existingOrder.rows[0].status, syncStatus: existingOrder.rows[0].sync_status }
      }
      if (!inserted) throw new Error('production_order_idempotency_in_progress')
    }
    await authorizeLocked()
    const { localFlow, designDeveloper, hasDesignIdentity } = await productionQuoteCreatorMode(client, session.unionId)
    const handlerId = designDeveloper ? session.unionId : input.handlerId || null
    if (handlerId) {
      const handler = await client.query(
        `SELECT 1 FROM users u
          WHERE u.feishu_union_id = $1 AND ${productionHandlerEligibilitySql('$2')} LIMIT 1`,
        [handlerId, session.unionId],
      )
      if (!handler.rows[0]) throw Object.assign(new Error('production_order_handler_invalid'), { statusCode: 400 })
    }
    const selectedCadImages = selectProductionOrderQuoteImages(productionOrderQuoteCadImages(locked.rows[0].payload), input.cadImageKeepIds)
    if (selectedCadImages.error) throw Object.assign(new Error('production_order_cad_images_invalid'), { statusCode: 400 })
    if (selectedCadImages.images.length + uploadedFiles.filter((file) => file.slot === 'cadImages').length > MAX_ORDER_IMAGE_COUNT) {
      throw Object.assign(new Error('production_order_too_many_cad_images'), { statusCode: 400 })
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
    const orderFiles = {
      ...payload,
      origin: localFlow ? 'test' : 'feishu',
      productionFlow: localFlow ? 'local' : 'feishu',
      handlerId,
      productImages: [...payload.productImages, ...uploadedMeta.productImages],
      customerLogos: [...payload.customerLogos, ...uploadedMeta.customerLogos],
      dxfFiles: [...payload.dxfFiles, ...uploadedMeta.dxfFiles],
      cadImages: [...selectedCadImages.images.map(image => typeof image.file_token === 'string' ? { ...image, inheritedQuoteCad: true } : image), ...uploadedMeta.cadImages],
    }
    const payloadWithFiles = { ...orderFiles, ...(designDeveloper ? productionQuoteDesignDefaults(orderFiles) : {}) }
    syncProductionFinalCad(payloadWithFiles, hasDesignIdentity)
    const orderType = [...new Set(input.orderType)][0] === '大货'
      ? '大货'
      : input.orderType.includes('串珠款')
        ? '串珠款'
        : input.orderType.includes('样品') ? '样品' : null
    const workflowStatus = orderType === '串珠款'
      ? handlerId ? '待跟单填写SKU' : '待指派跟单员'
      : designDeveloper ? '待确认供应商' : !input.orderType.length
        ? '待指派跟单员' : localFlow
      ? input.handlerId
        ? input.needsCadConfirmation ? '待提交CAD' : '待确认供应商'
        : '待指派跟单员'
      : input.needsCadConfirmation ? '待提交CAD' : '待确认供应商'
    await client.query(
      `INSERT INTO production_orders (
          id, quote_id, quote_version, created_by, handler_union_id, payload,
          create_method, salesperson_union_id, sku, order_type, workflow_status, sync_status
        ) VALUES ($1, $2, $3, $4, $5, $6, 'quote_system', $7, $8, $9, $10, $11)`,
      [
        orderId, quote.id, locked.rows[0].version, session.userId, handlerId, payloadWithFiles,
          session.unionId, textFields.sku || null, orderType, workflowStatus, localFlow ? 'synced' : 'pending',
      ],
    )
    await client.query(
      `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, $2, $3, 'production_order.create', 'production_order', $4, '{}'::jsonb, $5, 'web')`,
      [crypto.randomUUID(), session.userId, session.actingAsRole ?? null, orderId, { quoteId: quote.id, quoteVersion: locked.rows[0].version, payload: payloadWithFiles, assignmentCompleted: Boolean(handlerId && workflowStatus !== '待指派跟单员') }],
    )
    const outbox = localFlow ? null : await client.query<{ id: string }>(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
       VALUES ('feishu.production_order.create', 'production_order', $1, $2, $3) RETURNING id`,
    [orderId, { orderId, quoteId: quote.id }, `feishu.production_order.create:${orderId}`],
    )
    if (outbox) await enqueueJob(client, 'feishu.production_order.create', { orderId, outboxId: outbox.rows[0]?.id })
    if (idempotency) await client.query('UPDATE production_order_requests SET order_id = $2 WHERE idempotency_key = $1', [idempotency.key, orderId])
    await authorizeLocked()
    await client.query('COMMIT')
    createdResult = { orderId, quoteId: quote.id, status: 'created', syncStatus: localFlow ? 'synced' : 'pending' }
  } catch (error) {
    await client.query('ROLLBACK')
    await Promise.all(writtenPaths.map(async (filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  } finally {
    client.release()
  }
  if (!createdResult) throw new Error('production_order_create_result_missing')
  await notifyProductionCreated(pool, config, { orderId: createdResult.orderId, actorUnionId: session.unionId })
  return createdResult
}

export async function registerProductionOrderRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/production-orders/handlers', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    if (!scope.hasSalesRole && !scope.isSuperAdmin && !hasProductionWorkspaceAccess(await getProductionWorkspaceRoles(pool, session))) return reply.code(403).send({ error: 'production_order_forbidden' })
    const users = await pool.query<{ union_id: string; name: string; avatar_url: string | null }>(
      `SELECT DISTINCT u.feishu_union_id AS union_id, u.name
              ,u.avatar_url
       FROM users u
       WHERE ${productionHandlerEligibilitySql('$1')}
       ORDER BY u.name`,
      [session.unionId],
    )
    return { users: users.rows.map((user) => ({ unionId: user.union_id, name: user.name, avatarUrl: user.avatar_url })) }
  })

  app.get<{ Querystring: { recordId?: string } }>('/api/production-orders/defaults', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    if (!scope.hasSalesRole && !scope.isSuperAdmin) return reply.code(403).send({ error: 'production_order_forbidden' })
    if (!request.query.recordId) return reply.code(400).send({ error: 'quote_id_required' })
    try {
      const quote = await resolveQuote(pool, scope, request.query.recordId)
      return { quoteId: quote.id, ...buildProductionOrderQuoteDetails(quote, await loadQuoteOrderMetrics(pool, quote.id)) }
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode ?? 500
      return reply.code(status).send({ error: error instanceof Error ? error.message : 'production_order_defaults_failed' })
    }
  })

  app.post<{ Params: { recordId: string }; Body: unknown }>('/api/quotes/:recordId/production-orders', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    let idempotencyKey: string | null
    try {
      idempotencyKey = readProductionOrderIdempotencyKey(request.headers['idempotency-key'])
    } catch {
      return reply.code(400).send({ error: 'production_order_idempotency_key_invalid' })
    }
    let rawInput: unknown = request.body ?? {}
    const uploadedFiles: UploadedOrderFile[] = []
    if (request.isMultipart()) {
      let payloadSeen = false
      let totalBytes = 0
      try {
        for await (const part of request.parts()) {
          if (part.type === 'field' && part.fieldname === 'payload') {
            if (payloadSeen) return reply.code(400).send({ error: 'production_order_input_invalid' })
            payloadSeen = true
            try { rawInput = JSON.parse(String(part.value ?? '{}')) } catch { return reply.code(400).send({ error: 'production_order_input_invalid' }) }
          } else if (part.type === 'file') {
            const slot = part.fieldname
            if (slot !== 'productImages' && slot !== 'customerLogos' && slot !== 'dxfFiles' && slot !== 'cadImages') return reply.code(400).send({ error: 'production_order_attachment_invalid' })
            if (uploadedFiles.filter((file) => file.slot === slot).length >= 10) return reply.code(413).send({ error: 'too_many_production_order_attachments' })
            if (slot !== 'dxfFiles' && !part.mimetype.startsWith('image/')) return reply.code(415).send({ error: 'production_order_image_type_invalid' })
            const buffer = await part.toBuffer()
            totalBytes += buffer.byteLength
            if (totalBytes > MAX_ORDER_ATTACHMENT_TOTAL_BYTES) return reply.code(413).send({ error: 'production_order_attachment_total_too_large' })
            uploadedFiles.push({ slot, filename: part.filename || 'attachment.bin', mimetype: part.mimetype, buffer })
          }
        }
      } catch (error) {
        if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'production_order_attachment_too_large' })
        throw error
      }
    }
    const parsed = parseProductionOrderInput(rawInput)
    if (!parsed.success) return reply.code(400).send({ error: 'production_order_input_invalid' })
    const scope = await getQuoteScope(pool, session)
    if (!scope.hasSalesRole && !scope.isSuperAdmin) return reply.code(403).send({ error: 'production_order_forbidden' })
    try {
      const idempotency = idempotencyKey ? { key: idempotencyKey, fingerprint: productionOrderFingerprint(parsed.data, uploadedFiles) } : undefined
      return await createOne(pool, config, session, request.params.recordId, parsed.data, request, uploadedFiles, idempotency)
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode ?? 500
      const code = error instanceof Error ? error.message : ''
      if (code === 'production_order_idempotency_key_reused' || code === 'production_order_idempotency_in_progress') return reply.code(409).send({ error: code })
      request.log.error({ err: error, quoteId: request.params.recordId }, 'Production order creation failed')
      return reply.code(status).send({ error: error instanceof Error ? error.message : 'production_order_create_failed', requestId: request.id })
    }
  })

  app.post<{ Body: unknown }>('/api/production-orders/batch', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    let idempotencyKey: string | null
    try {
      idempotencyKey = readProductionOrderIdempotencyKey(request.headers['idempotency-key'])
    } catch {
      return reply.code(400).send({ error: 'production_order_idempotency_key_invalid' })
    }
    const parsed = parseProductionOrderBatchInput(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'production_order_batch_input_invalid' })
    const scope = await getQuoteScope(pool, session)
    if (!scope.hasSalesRole && !scope.isSuperAdmin) return reply.code(403).send({ error: 'production_order_forbidden' })
    const order = quoteOrderFieldsSchema.parse({})
    const fingerprint = idempotencyKey ? productionOrderFingerprint(order, []) : ''
    const results = await mapWithConcurrency(uniqueProductionOrderRecordIds(parsed.data.recordIds), PRODUCTION_ORDER_BATCH_CONCURRENCY, async (recordId) => {
      try {
        const idempotency = idempotencyKey ? { key: batchProductionOrderKey(idempotencyKey, recordId), fingerprint } : undefined
        return { recordId, ok: true, ...(await createOne(pool, config, session, recordId, order, request, [], idempotency)) }
      } catch (error) {
        return { recordId, ok: false, error: error instanceof Error ? error.message : 'production_order_create_failed' }
      }
    })
    return { ok: results.every((item) => item.ok), created: results.filter((item) => item.ok).length, failed: results.filter((item) => !item.ok).length, results }
  })

  app.post<{ Body: unknown }>('/api/production-orders/batch/preview', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsed = parseProductionOrderBatchInput(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'production_order_batch_input_invalid' })
    const scope = await getQuoteScope(pool, session)
    if (!scope.hasSalesRole && !scope.isSuperAdmin) return reply.code(403).send({ error: 'production_order_forbidden' })
    const recordIds = uniqueProductionOrderRecordIds(parsed.data.recordIds)
    const eligibility = await mapWithConcurrency(recordIds, PRODUCTION_ORDER_BATCH_CONCURRENCY, async (recordId) => {
      try { await resolveQuote(pool, scope, recordId); return true } catch (error) {
        const status = (error as { statusCode?: number }).statusCode
        if (status === 404 || status === 409) return false
        throw error
      }
    })
    const eligible = recordIds.filter((_, index) => eligibility[index])
    return { eligible, excludedCount: recordIds.length - eligible.length }
  })
}
