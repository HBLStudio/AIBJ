import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import type { FastifyRequest } from 'fastify'
import type { AppConfig } from '../../shared/config.js'
import type { BaseImage } from './feishu-base.js'
import { getSessionUser } from './feishu-auth.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { canCreateExcelProductionOrders, excelProductionOrderOriginsForRoles } from '../../shared/labor-actions.js'
import type { PreparedOrder } from './design-dev-orders.js'
import { findSupplierRoster, listSupplierRosterNames } from './purchaser-users.js'
import { parseQuoterProductionRequirements, insertDesignDevSupplierNote } from './design-dev-inbound.js'
import { authorizeProjectCreation, claimProjectCreation, type PublicProjectCreation } from './public-project-owner.js'

type SessionUser = NonNullable<Awaited<ReturnType<typeof getSessionUser>>>
export type TrustedExternalLaborIdentity = { app: string; user: SessionUser }

export function localLaborHandlerField(
  origin: PreparedOrder['origin'],
  designDevOwner: Pick<SessionUser, 'unionId' | 'name'>,
) {
  return origin === 'design_dev'
    ? [{ id: designDevOwner.unionId, id_type: 'union_id', name: designDevOwner.name }]
    : []
}

async function loadTrustedExternalLaborUser(
  client: { query: Pool['query'] },
  identity: TrustedExternalLaborIdentity,
): Promise<SessionUser | null> {
  const { user } = identity
  if (!user.userId || !user.unionId) return null
  const result = await client.query<{
    user_id: string
    union_id: string
    name: string
    avatar_url: string | null
    gray_enabled: boolean
  }>(
    `SELECT id AS user_id, feishu_union_id AS union_id, name, avatar_url, gray_enabled
       FROM users
      WHERE id = $1 AND feishu_union_id = $2 AND is_active = true`,
    [user.userId, user.unionId],
  )
  const current = result.rows[0]
  if (!current) return null
  return {
    userId: current.user_id,
    unionId: current.union_id,
    name: current.name,
    avatarUrl: current.avatar_url,
    actingAsRole: null,
    grayEnabled: true,
  }
}

export async function assertDesignDevSuppliersInRoster(
  pool: Pick<Pool, 'query'>,
  orders: Array<Pick<PreparedOrder, 'origin' | 'supplier'>>,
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

function optionalNumber(value: string, code: string) {
  if (!value) return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) throw Object.assign(new Error(code), { statusCode: 400 })
  return number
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
    const storagePath = path.posix.join('labor-fee-assets', orderId, `${assetId}-${safeName}`)
    const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
    await fs.mkdir(path.dirname(absolutePath), { recursive: true })
    await fs.writeFile(absolutePath, file.buffer)
    writtenPaths.push(absolutePath)
    await client.query(
      `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
       VALUES ($1, $2, $3, $4, $5, $6, 'labor_fee')`,
      [assetId, storagePath, file.filename, file.mimetype, file.buffer.byteLength, crypto.createHash('sha256').update(file.buffer).digest('hex')],
    )
    images.push({ asset_id: assetId, name: file.filename, content_type: file.mimetype })
  }
  return images
}

async function loadExistingOrders(client: { query: Pool['query'] }, orderIds: string[]) {
  if (!orderIds.length) return []
  const result = await client.query<{ id: string; status: string; sync_status: string }>(
    'SELECT id, status, sync_status FROM labor_fee_confirmations WHERE id = ANY($1::uuid[]) ORDER BY created_at',
    [orderIds],
  )
  return result.rows.map((row) => ({ orderId: row.id, status: row.status, syncStatus: row.sync_status }))
}

export async function createLocalLaborEntries(
  pool: Pool,
  config: AppConfig,
  session: SessionUser,
  orders: PreparedOrder[],
  request: FastifyRequest,
  idempotency?: { key: string; fingerprint: string },
  trustedExternalIdentity?: TrustedExternalLaborIdentity,
  project?: PublicProjectCreation,
) {
  if (!session.userId) throw Object.assign(new Error('design_dev_order_create_failed'), { statusCode: 500 })
  if (project && (orders.length !== 1 || project.kind !== 'labor')) throw Object.assign(new Error('invalid_orders'), { statusCode: 400 })
  if (trustedExternalIdentity && (trustedExternalIdentity.user.userId !== session.userId || trustedExternalIdentity.user.unionId !== session.unionId)) {
    throw Object.assign(new Error('design_dev_order_forbidden'), { statusCode: 403 })
  }
  const client = await pool.connect()
  const writtenPaths: string[] = []
  let commitAttempted = false
  try {
    await client.query('BEGIN')
    const authorizeCurrent = async () => {
      if (project) await authorizeProjectCreation(client, config, project)
      const current = trustedExternalIdentity
        ? await loadTrustedExternalLaborUser(client, trustedExternalIdentity)
        : await getSessionUser(request, config, client)
      if (!current || current.userId !== session.userId || current.unionId !== session.unionId) {
        throw Object.assign(new Error('design_dev_order_forbidden'), { statusCode: 403 })
      }
      const authorizationPool = client as unknown as Pool
      const roles = await getWorkspaceRoles(authorizationPool, current)
      const origins = excelProductionOrderOriginsForRoles(roles)
      if (!hasLaborWorkspaceAccess(roles) || !canCreateExcelProductionOrders(roles)
        || !await hasPolicyAction(authorizationPool, current, 'labor', 'labor.design_dev_order.create')
        || orders.some(order => !origins.includes(order.origin))) {
        throw Object.assign(new Error('design_dev_order_forbidden'), { statusCode: 403 })
      }
      session = current
    }
    await authorizeCurrent()
    const people = project ? await authorizeProjectCreation(client, config, project) : null
    const salesperson = people?.owner ?? session
    const laborQuoter = people?.quoter ?? session
    const projectClaim = project ? await claimProjectCreation(client, project) : null
    if (projectClaim?.replay) {
      const existing = (await client.query<{ id: string }>('SELECT id FROM labor_fee_confirmations WHERE production_quote_id=$1 AND deleted_at IS NULL', [projectClaim.entityId])).rows[0]
      if (!existing) throw Object.assign(new Error('creation_receipt_unavailable'), { statusCode: 409 })
      const records = await loadExistingOrders(client, [existing.id])
      await authorizeCurrent()
      await client.query('COMMIT')
      return { created: records.length, records }
    }
    if (idempotency && !project) {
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
        if (records.length !== existing.order_ids.length) throw Object.assign(new Error('design_dev_order_idempotency_key_reused'), { statusCode: 409 })
        await authorizeCurrent()
        await client.query('COMMIT')
        return { created: records.length, records }
      }
      if (!inserted) throw Object.assign(new Error('design_dev_order_idempotency_in_progress'), { statusCode: 409 })
    }

    await authorizeCurrent()
    await assertDesignDevSuppliersInRoster(client, orders)

    const records: Array<{ orderId: string; status: string; syncStatus: string }> = []
    for (const order of orders) {
      const orderId = crypto.randomUUID()
      const productImages = await persistOrderImages(client, config, orderId, order.images, writtenPaths)
      const packagingImages = await persistOrderImages(client, config, orderId, order.packagingImages, writtenPaths)
      const cadImages = await persistOrderImages(client, config, orderId, order.cadImages, writtenPaths)
      const parsedRequirements = order.origin === 'quoter' ? parseQuoterProductionRequirements(order.productionRequirements) : { material: '', style: '' }
      const castingWeight = optionalNumber(order.castingWeight, 'design_dev_order_casting_weight_invalid')
      const supplier = order.supplier ? await findSupplierRoster(client, order.supplier) : null
      const quoter = await client.query<{ id: string; name: string | null }>(
        'SELECT id, name FROM users WHERE feishu_union_id = $1 AND is_active = true LIMIT 1', [laborQuoter.unionId],
      )
      const numericPrice = optionalNumber(order.unitPrice, 'design_dev_order_unit_price_invalid')
      const quantity = optionalNumber(order.orderQuantity, 'design_dev_order_quantity_invalid')
      const initialStatus = '报价处理'
      const fields: Record<string, unknown> = {
        SKU: order.sku,
        客户名称: order.origin === 'design_dev' ? order.customerName : '',
        款式: order.style || parsedRequirements.style || '',
        材质: order.origin === 'design_dev' ? '不锈钢' : parsedRequirements.material || '',
        生产要求: order.productionRequirements,
        供应商: order.supplier,
        修改供应商: order.supplier,
        数量: quantity ?? '',
        下单数量: quantity ?? '',
        产品图: productImages,
        包装图: packagingImages,
        CAD图: cadImages,
        建单身份: order.origin,
        ...(order.origin === 'design_dev' ? { 订单类型: [order.orderType], 设计开发上传: true, 单价: numericPrice ?? '', 克重: order.gramWeight } : {}),
        ...(order.origin === 'quoter' ? { 工费: numericPrice ?? '', 倒模重量: castingWeight ?? '' } : {}),
        业务备注: order.origin === 'design_dev' ? order.businessNote : order.remark,
        业务员: [{ id: salesperson.unionId, id_type: 'union_id', name: salesperson.name }],
        跟单员: localLaborHandlerField(order.origin, salesperson),
        报价员: [{ id: laborQuoter.unionId, id_type: 'union_id', name: quoter.rows[0]?.name ?? laborQuoter.name }],
        采购员: supplier?.purchaserUnionId ? [{ id: supplier.purchaserUnionId, id_type: 'union_id', name: supplier.purchaserName }] : [],
        确认工费状态: initialStatus,
        合同状态: '未下发',
      }
      let payload: Record<string, unknown> = {
        source: { origin: 'local_labor_entry', created_by_union_id: session.unionId },
        fields,
      }
      const rootId = projectClaim?.entityId ?? crypto.randomUUID()
      const productionQuote = await client.query<{ id: string; payload: Record<string, unknown> }>(
        `INSERT INTO production_quotes
          (source_base_token, source_table_id, feishu_record_id, status, labor_type, labor_status,
           contract_status, primary_quoter_union_id, effective_quoter_union_id, purchaser_union_id,
           supplier_name, final_amount, payload, sync_status, id)
         VALUES ($1, 'labor_fee_confirmations', NULL, $6, '原始工费', $6, '未下发', $2, $2, $3, $4, NULL, $5, 'synced', $7)
         RETURNING id, payload`,
        [`local_labor_entry:${orderId}`, laborQuoter.unionId, supplier?.purchaserUnionId ?? null, order.supplier, JSON.stringify(payload), initialStatus, rootId],
      )
      const productionQuoteId = productionQuote.rows[0]?.id
      if (!productionQuoteId) throw new Error('design_dev_order_create_failed')
      if (project) payload = productionQuote.rows[0].payload
      const insertedLabor = await client.query<{ id: string }>(
        `INSERT INTO labor_fee_confirmations
          (id, production_quote_id, status, owner_id, final_price, snapshot, sync_status)
         VALUES ($1, $2, $6, $3, $4, $5, 'synced') RETURNING id`,
        [orderId, productionQuoteId, quoter.rows[0]?.id ?? session.userId, numericPrice, JSON.stringify({ fields }), initialStatus],
      )
      const laborId = insertedLabor.rows[0]?.id
      if (!laborId) throw new Error('design_dev_order_create_failed')
      await insertDesignDevSupplierNote(client, laborId, {
        origin: order.origin, remark: order.remark, handlerUnionId: session.unionId,
        gramWeight: order.gramWeight, castingWeight: null, unitPrice: numericPrice,
        material: null, style: order.style,
      })
      await client.query(
        `INSERT INTO supplier_contracts (production_quote_id, status, supplier_name, owner_id, payload, sync_status)
         VALUES ($1, '未下发', $2, $3, $4, 'synced')`,
        [productionQuoteId, order.supplier, supplier?.purchaserUnionId ? (await client.query<{ id: string }>('SELECT id FROM users WHERE feishu_union_id = $1 AND is_active = true LIMIT 1', [supplier.purchaserUnionId])).rows[0]?.id ?? null : null, JSON.stringify(payload)],
      )
      await client.query(
        `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, $3, 'labor.create', 'labor_fee_confirmation', $4, '{}'::jsonb, $5, 'web')`,
        [crypto.randomUUID(), session.userId, session.actingAsRole ?? null, laborId, { productionQuoteId, fields }],
      )
      records.push({ orderId: laborId, status: initialStatus, syncStatus: 'synced' })
    }
    if (idempotency && !project) {
      await client.query(
        'UPDATE design_dev_order_requests SET order_ids = $2 WHERE idempotency_key = $1',
        [idempotency.key, records.map((item) => item.orderId)],
      )
    }
    await authorizeCurrent()
    commitAttempted = true
    await client.query('COMMIT')
    return { created: records.length, records }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (!commitAttempted) await Promise.all(writtenPaths.map(async (filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  } finally {
    client.release()
  }
}
