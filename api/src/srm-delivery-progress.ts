import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { isTestRecord } from '../../shared/test-records.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-order-workflow.js'
import { businessRecordIdSql } from './business-record-ids.js'
import { getSessionUser } from './feishu-auth.js'
import { hasContractWorkspaceAccess } from './contract-access.js'
import { requireVisibleContract } from './contract-read.js'
import { getContractWorkspaceRoles } from './labor-workspace-access.js'
import { getPolicyActionKeys } from './permission-policies.js'
import {
  applyProductionVisibility,
  getProductionWorkspaceRoles,
  hasProductionWorkspaceAccess,
} from './production-order-access.js'
import { getProductionSameOwnerPolicy, productionRecordAccess } from './production-same-owner-access.js'
import {
  loadCollaborationConfig,
  signCollaborationRequest,
  type CollaborationConfig,
} from './supplier-collaboration-outbox.js'

export type SrmDeliveryAlert =
  | 'normal'
  | 'due_soon'
  | 'due_today'
  | 'overdue'
  | 'severe_overdue'
  | 'promised_late'
  | 'missing_due_date'
  | 'completed'

export type SrmProductionState = 'normal' | 'pause_requested' | 'resume_requested'

export type SrmDeliveryProgressItem = {
  contractId: string
  orderId: string
  purchaseNo: string
  status: 'review' | 'published'
  statusLabel: string
  effectiveQuantity: string | null
  shippedQuantity: string
  remainingQuantity: string | null
  unit: string
  dueDate: string | null
  promisedShipDate: string | null
  firstPromisedShipDate: string | null
  progressNote: string
  progressUpdatedAt: string | null
  overdueDays: number
  deliveryAlert: SrmDeliveryAlert
  shipmentCount: number
  lastShippedOn: string | null
  productionState: SrmProductionState
  hasPendingChange: boolean
  sourceConflict: boolean
  updatedAt: string
}

export type SrmDeliveryProgressResponse = {
  available: boolean
  reason?: 'not_configured' | 'unreachable'
  item: SrmDeliveryProgressItem | null
  srmOrderUrl?: string
}

export const SRM_DELIVERY_PROGRESS_PATH = '/api/integrations/v1/delivery-progress/query'
export const SRM_DELIVERY_PROGRESS_TIMEOUT_MS = 2500
export const SRM_DELIVERY_PROGRESS_CACHE_TTL_MS = 45_000
const MAX_CACHE_ENTRIES = 500

type CacheEntry = {
  expiresAt: number
  value: { available: boolean; reason?: 'not_configured' | 'unreachable'; item: SrmDeliveryProgressItem | null }
}

const progressCache = new Map<string, CacheEntry>()

export function clearSrmDeliveryProgressCache() {
  progressCache.clear()
}

function pruneCacheIfNeeded(now: number) {
  if (progressCache.size < MAX_CACHE_ENTRIES) return
  for (const [key, entry] of progressCache) {
    if (entry.expiresAt <= now) progressCache.delete(key)
  }
  while (progressCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = progressCache.keys().next().value
    if (firstKey === undefined) break
    progressCache.delete(firstKey)
  }
}

export function buildSrmDeliveryProgressRequest(
  collab: CollaborationConfig,
  dataScope: '正式业务' | '隔离测试',
  contractIds: string[],
  options: { timestamp?: string; eventId?: string } = {},
) {
  const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000))
  const eventId = options.eventId ?? crypto.randomUUID()
  const bodyJson = JSON.stringify({
    运行环境: collab.env,
    数据范围: dataScope,
    合同永久编号列表: contractIds,
  })
  const headers = signCollaborationRequest({
    env: collab.env,
    method: 'POST',
    path: SRM_DELIVERY_PROGRESS_PATH,
    timestamp,
    eventId,
    body: bodyJson,
    keyId: collab.keyId,
    secret: collab.secret,
  })
  const baseUrl = (collab.targetBaseUrl ?? '').replace(/\/+$/, '')
  return {
    url: `${baseUrl}${SRM_DELIVERY_PROGRESS_PATH}`,
    bodyJson,
    headers,
    timestamp,
    eventId,
  }
}

function normalizeSrmItem(raw: unknown): SrmDeliveryProgressItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.contractId !== 'string' || !r.contractId.trim()) return null
  const status = r.status === 'published' ? 'published' : 'review'
  const deliveryAlerts = new Set<SrmDeliveryAlert>([
    'normal',
    'due_soon',
    'due_today',
    'overdue',
    'severe_overdue',
    'promised_late',
    'missing_due_date',
    'completed',
  ])
  const productionStates = new Set<SrmProductionState>(['normal', 'pause_requested', 'resume_requested'])
  return {
    contractId: r.contractId,
    orderId: typeof r.orderId === 'string' ? r.orderId : '',
    purchaseNo: typeof r.purchaseNo === 'string' ? r.purchaseNo : '',
    status,
    statusLabel: typeof r.statusLabel === 'string' ? r.statusLabel : (status === 'published' ? '已下发' : '待下发'),
    effectiveQuantity: typeof r.effectiveQuantity === 'string' ? r.effectiveQuantity : null,
    shippedQuantity: typeof r.shippedQuantity === 'string' ? r.shippedQuantity : '0',
    remainingQuantity: typeof r.remainingQuantity === 'string' ? r.remainingQuantity : null,
    unit: typeof r.unit === 'string' && r.unit.trim() ? r.unit : '件',
    dueDate: typeof r.dueDate === 'string' ? r.dueDate : null,
    promisedShipDate: typeof r.promisedShipDate === 'string' ? r.promisedShipDate : null,
    firstPromisedShipDate: typeof r.firstPromisedShipDate === 'string' ? r.firstPromisedShipDate : null,
    progressNote: typeof r.progressNote === 'string' ? r.progressNote : '',
    progressUpdatedAt: typeof r.progressUpdatedAt === 'string' ? r.progressUpdatedAt : null,
    overdueDays: typeof r.overdueDays === 'number' && Number.isFinite(r.overdueDays) ? r.overdueDays : 0,
    deliveryAlert: deliveryAlerts.has(r.deliveryAlert as SrmDeliveryAlert) ? (r.deliveryAlert as SrmDeliveryAlert) : 'normal',
    shipmentCount: typeof r.shipmentCount === 'number' && Number.isFinite(r.shipmentCount) ? r.shipmentCount : 0,
    lastShippedOn: typeof r.lastShippedOn === 'string' ? r.lastShippedOn : null,
    productionState: productionStates.has(r.productionState as SrmProductionState) ? (r.productionState as SrmProductionState) : 'normal',
    hasPendingChange: r.hasPendingChange === true,
    sourceConflict: r.sourceConflict === true,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  }
}

export function sanitizeSrmDeliveryProgressForRole(
  item: SrmDeliveryProgressItem | null,
  options: { canAccessContract: boolean; baseUrl?: string },
): { item: SrmDeliveryProgressItem | null; srmOrderUrl?: string } {
  if (!item) return { item: null }
  if (!options.canAccessContract) {
    return {
      item: {
        ...item,
        orderId: '',
        purchaseNo: '',
      },
    }
  }
  const baseUrl = options.baseUrl?.trim().replace(/\/+$/, '')
  const srmOrderUrl = baseUrl && item.orderId
    ? `${baseUrl}/orders/${encodeURIComponent(item.orderId)}`
    : undefined
  return {
    item,
    ...(srmOrderUrl ? { srmOrderUrl } : {}),
  }
}

export async function querySrmDeliveryProgress(
  config: AppConfig,
  contractId: string,
  options: {
    isTest: boolean
    refresh?: boolean
    fetchImpl?: typeof fetch
    timeoutMs?: number
    nowMs?: number
  },
): Promise<{ available: boolean; reason?: 'not_configured' | 'unreachable'; item: SrmDeliveryProgressItem | null }> {
  const collab = loadCollaborationConfig(config)
  if (!collab || !collab.targetBaseUrl?.trim()) {
    return { available: false, reason: 'not_configured', item: null }
  }
  const configuredScope: '正式业务' | '隔离测试' = collab.dataScope === '隔离测试' ? '隔离测试' : '正式业务'
  // Enforce strict isolation between regular business records and isolated test records.
  if (options.isTest && configuredScope !== '隔离测试') {
    return { available: true, item: null }
  }
  if (!options.isTest && configuredScope === '隔离测试') {
    return { available: true, item: null }
  }
  const dataScope: '正式业务' | '隔离测试' = configuredScope
  const now = options.nowMs ?? Date.now()
  const cacheKey = `${collab.targetBaseUrl.trim().replace(/\/+$/, '')}|${collab.env}|${dataScope}|${contractId}`
  if (!options.refresh) {
    const cached = progressCache.get(cacheKey)
    if (cached && cached.expiresAt > now) {
      return cached.value
    }
  }

  const req = buildSrmDeliveryProgressRequest(collab, dataScope, [contractId])
  const fetchFn = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? SRM_DELIVERY_PROGRESS_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  try {
    const response = await fetchFn(req.url, {
      method: 'POST',
      headers: req.headers,
      body: req.bodyJson,
      signal: controller.signal,
    })
    if (!response.ok) {
      return { available: false, reason: 'unreachable', item: null }
    }
    const payload = await response.json().catch(() => null) as { items?: unknown[] } | null
    if (!payload || !Array.isArray(payload.items)) {
      return { available: false, reason: 'unreachable', item: null }
    }
    const items = payload.items
      .map(normalizeSrmItem)
      .filter((entry): entry is SrmDeliveryProgressItem => Boolean(entry))
    const matched = items.find((entry) => entry.contractId === contractId) ?? null
    const result = { available: true, item: matched }
    pruneCacheIfNeeded(now)
    progressCache.set(cacheKey, { expiresAt: now + SRM_DELIVERY_PROGRESS_CACHE_TTL_MS, value: result })
    return result
  } catch {
    return { available: false, reason: 'unreachable', item: null }
  } finally {
    clearTimeout(timer)
  }
}

async function isContractTestRecord(pool: Pool, contractId: string): Promise<boolean> {
  const result = await pool.query<{
    pq_payload: unknown
    purchaser_union_id: string | null
    effective_quoter_union_id: string | null
    po_payload: unknown
    salesperson_union_id: string | null
    handler_union_id: string | null
  }>(
    `SELECT pq.payload AS pq_payload, pq.purchaser_union_id, pq.effective_quoter_union_id,
            po.payload AS po_payload, po.salesperson_union_id, po.handler_union_id
       FROM supplier_contracts c
       JOIN production_quotes pq ON pq.id = c.production_quote_id
       LEFT JOIN LATERAL (
         SELECT payload, salesperson_union_id, handler_union_id
           FROM production_orders
          WHERE deleted_at IS NULL
            AND (id = pq.production_order_id OR (pq.production_record_id IS NOT NULL AND feishu_record_id = pq.production_record_id))
          ORDER BY CASE WHEN id = pq.production_order_id THEN 0 ELSE 1 END, updated_at DESC, id DESC
          LIMIT 1
       ) po ON true
      WHERE c.id = $1
      LIMIT 1`,
    [contractId],
  )
  const row = result.rows[0]
  if (!row) return false
  return isTestRecord({
    payload: row.pq_payload,
    purchaser_union_id: row.purchaser_union_id,
    effective_quoter_union_id: row.effective_quoter_union_id,
  }) || isTestRecord({
    payload: row.po_payload,
    salesperson_union_id: row.salesperson_union_id,
    handler_union_id: row.handler_union_id,
  })
}

export async function registerSrmDeliveryProgressRoutes(
  app: FastifyInstance,
  config: AppConfig,
  pool: Pool | null,
  options: { fetchImpl?: typeof fetch } = {},
) {
  app.get<{ Params: { id: string }; Querystring: { refresh?: string } }>(
    '/api/supplier-contracts/:id/srm-delivery-progress',
    async (request, reply) => {
      const loaded = await requireVisibleContract(
        { ...request, params: { recordId: request.params.id } } as never,
        reply,
        config,
        pool,
      )
      if (!loaded) return
      const collab = loadCollaborationConfig(config)
      if (!collab || !collab.targetBaseUrl?.trim()) {
        return { available: false, reason: 'not_configured', item: null } satisfies SrmDeliveryProgressResponse
      }
      const isTest = await isContractTestRecord(loaded.pool, loaded.row.id)
      const queried = await querySrmDeliveryProgress(config, loaded.row.id, {
        isTest,
        refresh: request.query.refresh === '1',
        fetchImpl: options.fetchImpl,
      })
      if (!queried.available) {
        return { available: false, reason: queried.reason, item: null } satisfies SrmDeliveryProgressResponse
      }
      const sanitized = sanitizeSrmDeliveryProgressForRole(queried.item, {
        canAccessContract: true,
        baseUrl: collab.targetBaseUrl,
      })
      return {
        available: true,
        item: sanitized.item,
        ...(sanitized.srmOrderUrl ? { srmOrderUrl: sanitized.srmOrderUrl } : {}),
      } satisfies SrmDeliveryProgressResponse
    },
  )

  app.get<{ Params: { id: string }; Querystring: { refresh?: string } }>(
    '/api/production-orders/:id/srm-delivery-progress',
    async (request, reply) => {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const roles = await getProductionWorkspaceRoles(pool, session)
      if (!hasProductionWorkspaceAccess(roles)) {
        return reply.code(403).send({ error: 'production_workspace_forbidden' })
      }
      const orderKey = request.params.id?.trim() ?? ''
      if (!orderKey || orderKey.length > 200) {
        return reply.code(404).send({ error: 'production_order_not_found' })
      }
      const conditions = [
        'po.deleted_at IS NULL',
        `(po.id::text = $1 OR po.feishu_record_id = $1 OR ${businessRecordIdSql('production', 'po.id')} = $1)`,
        productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY),
      ]
      const values: Array<string | number | string[]> = [orderKey]
      applyProductionVisibility(conditions, values, roles, session.unionId)
      const orderResult = await pool.query<{
        id: string
        feishu_record_id: string | null
        salesperson_union_id: string | null
        handler_union_id: string | null
        payload: Record<string, unknown> | null
      }>(
        `SELECT po.id, po.feishu_record_id, po.salesperson_union_id, po.handler_union_id, po.payload
           FROM production_orders po
          WHERE ${conditions.join(' AND ')}
          LIMIT 1`,
        values,
      )
      const order = orderResult.rows[0]
      if (!order) return reply.code(404).send({ error: 'production_order_not_found' })

      const collab = loadCollaborationConfig(config)
      if (!collab || !collab.targetBaseUrl?.trim()) {
        return { available: false, reason: 'not_configured', item: null } satisfies SrmDeliveryProgressResponse
      }

      const contractResult = await pool.query<{
        contract_id: string
        pq_payload: unknown
        purchaser_union_id: string | null
        effective_quoter_union_id: string | null
      }>(
        `SELECT c.id AS contract_id, pq.payload AS pq_payload,
                pq.purchaser_union_id, pq.effective_quoter_union_id
           FROM production_quotes pq
           JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
          WHERE pq.deleted_at IS NULL
            AND (pq.production_order_id = $1 OR ($2::text IS NOT NULL AND pq.production_record_id = $2))
            AND COALESCE(NULLIF(BTRIM(pq.contract_status), ''), NULLIF(BTRIM(c.status), ''), '未下发') <> '已作废'
          ORDER BY CASE WHEN COALESCE(NULLIF(BTRIM(pq.contract_status), ''), NULLIF(BTRIM(c.status), '')) IN ('已下发', '已变更', '已变更已下发') THEN 0 ELSE 1 END ASC,
                   c.updated_at DESC, c.id DESC
          LIMIT 1`,
        [order.id, order.feishu_record_id],
      )
      const linkedContract = contractResult.rows[0]
      if (!linkedContract) {
        return { available: true, item: null } satisfies SrmDeliveryProgressResponse
      }

      const isTest = isTestRecord(order) || isTestRecord({
        payload: linkedContract.pq_payload,
        purchaser_union_id: linkedContract.purchaser_union_id,
        effective_quoter_union_id: linkedContract.effective_quoter_union_id,
      })

      const queried = await querySrmDeliveryProgress(config, linkedContract.contract_id, {
        isTest,
        refresh: request.query.refresh === '1',
        fetchImpl: options.fetchImpl,
      })
      if (!queried.available) {
        return { available: false, reason: queried.reason, item: null } satisfies SrmDeliveryProgressResponse
      }

      const currentKeys = await getPolicyActionKeys(pool, session, 'production')
      const handlerId = order.handler_union_id || (typeof order.payload?.handlerId === 'string' ? order.payload.handlerId : null)
      const access = productionRecordAccess(
        roles,
        currentKeys,
        session.unionId,
        order.salesperson_union_id,
        handlerId,
        await getProductionSameOwnerPolicy(pool, session, roles, currentKeys),
      )
      const canSeeSupplier = roles.has('super_admin')
        || roles.has('workspace_reader')
        || roles.has('workspace_editor')
        || !roles.has('sales')
        || Boolean(access.sameOwnerAccess)
      const contractRoles = await getContractWorkspaceRoles(pool, session)
      const canAccessContract = canSeeSupplier && hasContractWorkspaceAccess(contractRoles)

      const sanitized = sanitizeSrmDeliveryProgressForRole(queried.item, {
        canAccessContract,
        baseUrl: collab.targetBaseUrl,
      })
      return {
        available: true,
        item: sanitized.item,
        ...(sanitized.srmOrderUrl ? { srmOrderUrl: sanitized.srmOrderUrl } : {}),
      } satisfies SrmDeliveryProgressResponse
    },
  )
}
