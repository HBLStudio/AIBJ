import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import {
  MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS,
  PRODUCTION_CUSTOM_EXPORT_FIELDS,
  PRODUCTION_CUSTOM_EXPORT_PATH,
  PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH,
  canUseProductionCustomExport,
  isProductionTimelinessColumn,
  normalizeProductionCustomExportFields,
  productionCustomExportFields,
  productionCustomExportLabel,
  type ProductionCustomExportFieldId,
} from '../../shared/production-custom-export.js'
import { canSeeProductionConfirmedLaborFee } from '../../shared/production-list-fields.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { businessRecordIdJoin } from './business-record-ids.js'
import { getSessionUser } from './feishu-auth.js'
import { applyProductionVisibility, canCreateProductionOrder, canFollowProductionOrder, getProductionWorkspaceRoles } from './production-order-access.js'
import { productionListExtraPayloadSql } from './production-order-list-extra-fields.js'
import {
  productionBusinessRequirementsSql,
  productionBusinessSkuSql,
  productionColumnFilterExpressions,
  productionFollowerRequirementsSql,
  productionFollowerSkuSql,
  productionListFromSql,
  productionListMabangOrderSql,
  productionSaleCurrencySql,
  productionSaleExchangeRateSql,
  productionSalePriceRmbSql,
  productionSalePriceSql,
} from './production-order-list-query.js'
import { createProductionCustomExportWorkbook, ProductionCustomExportTooLargeError } from './production-custom-export-workbook.js'
import { loadProductionCustomExportAttachment } from './production-custom-export-images.js'
import { productionCustomExportCells, productionCustomExportSource } from './production-custom-export-values.js'
import { productionTimelinessEventsSql } from './production-timeliness-query.js'
import { productionPushedAtSql } from './production-pushed-at.js'
import { productionExportListOrderSchema, productionExportOrderSql, ProductionExportOrderError } from './production-list-order.js'
import { getPolicyActionKeys, type PermissionSession } from './permission-policies.js'
import { getProductionSameOwnerPolicy, productionRecordAccess, type ProductionSameOwnerPolicy } from './production-same-owner-access.js'
import type { ProductionExportListOrder } from '../../shared/production-export-order.js'

const fieldSchema = z.array(z.string().trim().min(1).max(100)).min(1).max(PRODUCTION_CUSTOM_EXPORT_FIELDS.length)
const preferenceSchema = z.object({ fields: fieldSchema }).strict()
const exportSchema = z.object({
  recordIds: z.array(z.string().trim().min(1).max(200)).min(1).max(MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS),
  fields: fieldSchema,
  listOrder: productionExportListOrderSchema.optional(),
})

export class ProductionCustomExportError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code) }
}

export function productionCustomExportAccess(roles: Iterable<string>, actionKeys = new Set<string>(), sameOwnerPolicy: ProductionSameOwnerPolicy = null) {
  const assigned = new Set(roles)
  const baseCanSeeSupplier = assigned.has('super_admin') || assigned.has('workspace_reader') || assigned.has('workspace_editor') || !assigned.has('sales')
  const canUseSameOwnerFields = Boolean(sameOwnerPolicy) || canCreateProductionOrder(assigned) && canFollowProductionOrder(assigned)
    && actionKeys.has('production.order.edit_sales') && actionKeys.has('production.order.edit_follower')
  return {
    baseCanSeeSupplier, canSeeSupplier: baseCanSeeSupplier || canUseSameOwnerFields,
    canSeeConfirmedLaborFee: canSeeProductionConfirmedLaborFee(assigned), actionKeys, sameOwnerPolicy,
  }
}

export function parseProductionCustomExportFields(fields: readonly string[], roles: Iterable<string>, access = productionCustomExportAccess(roles)) {
  if (!canUseProductionCustomExport(roles)) throw new ProductionCustomExportError('production_custom_export_forbidden', 403)
  const normalized = normalizeProductionCustomExportFields(fields, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
  if (!normalized.length || normalized.length !== new Set(fields).size || normalized.length !== fields.length) {
    throw new ProductionCustomExportError('production_custom_export_fields_invalid', 400)
  }
  return { fields: normalized, access }
}

export function parseProductionCustomExportBody(body: unknown, roles: Iterable<string>, access = productionCustomExportAccess(roles)) {
  const parsed = exportSchema.safeParse(body)
  if (!parsed.success) throw new ProductionCustomExportError('production_custom_export_invalid', 400)
  const recordIds: string[] = []
  for (const id of parsed.data.recordIds) if (!recordIds.includes(id)) recordIds.push(id)
  return { recordIds, ...parseProductionCustomExportFields(parsed.data.fields, roles, access), listOrder: parsed.data.listOrder }
}

function storedFields(value: unknown, access: ReturnType<typeof productionCustomExportAccess>) {
  if (!Array.isArray(value)) return null
  const fields = normalizeProductionCustomExportFields(value.filter((item): item is string => typeof item === 'string'), access.canSeeSupplier, access.canSeeConfirmedLaborFee)
  return fields.length ? fields : null
}

async function authorize(request: FastifyRequest, reply: FastifyReply, config: AppConfig, pool: Pool | null) {
  const session = await getSessionUser(request, config, pool)
  if (!session) { reply.code(401).send({ error: 'unauthenticated' }); return null }
  if (!pool) { reply.code(503).send({ error: 'database_not_configured' }); return null }
  const roles = await getProductionWorkspaceRoles(pool, session)
  if (!canUseProductionCustomExport(roles)) { reply.code(403).send({ error: 'production_custom_export_forbidden' }); return null }
  const actionKeys = await getPolicyActionKeys(pool, session, 'production')
  const sameOwnerPolicy = await getProductionSameOwnerPolicy(pool, session, roles, actionKeys)
  return { pool, roles, unionId: session.unionId, session, access: productionCustomExportAccess(roles, actionKeys, sameOwnerPolicy) }
}

function failed(request: FastifyRequest, reply: FastifyReply, error: unknown, fallback: string) {
  const code = (error as { code?: string }).code
  if (code === '23503') return reply.code(409).send({ error: 'production_custom_export_owner_missing', requestId: request.id })
  request.log.error({ err: error }, 'Production custom export request failed')
  return reply.code(500).send({ error: fallback, requestId: request.id })
}

export async function loadProductionCustomExportRows(pool: Pool, config: AppConfig, input: {
  recordIds: string[]
  fields: ProductionCustomExportFieldId[]
  roles: Iterable<string>
  unionId: string
  session?: PermissionSession
  listOrder?: ProductionExportListOrder
  access: ReturnType<typeof productionCustomExportAccess>
}) {
  const conditions = [
    'po.deleted_at IS NULL',
    productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY),
    'po.id::text = ANY($1::text[])',
  ]
  const values: Array<string | string[]> = [input.recordIds]
  applyProductionVisibility(conditions, values, input.roles, input.unionId)
  const orderSql = await productionExportOrderSql({ pool, session: input.session ?? { userId: null, unionId: input.unionId }, roles: input.roles, listOrder: input.listOrder, values })
  const supplierSql = input.access.canSeeSupplier ? productionColumnFilterExpressions.supplier.expression : 'NULL::text'
  const includeTimeliness = input.fields.some(isProductionTimelinessColumn)
  const result = await pool.query<Record<string, unknown>>(
    `SELECT po.id::text, production_business.business_id AS business_id, po.feishu_record_id, po.salesperson_union_id,
            ${productionListMabangOrderSql} AS mabang_order, po.sku, po.payload->>'sku' AS payload_sku,
            q.payload #>> '{fields,SKU}' AS quote_sku, ${productionBusinessSkuSql} AS business_sku,
            ${productionFollowerSkuSql} AS follower_sku, ${productionBusinessRequirementsSql} AS business_requirements,
            ${productionFollowerRequirementsSql} AS follower_requirements, po.create_method, po.order_type,
            po.payload->'orderType' AS payload_order_type, po.workflow_status,
            COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) AS handler_union_id,
            follower.name AS handler_name, sales.name AS salesperson_name, quoter.name AS quoter_name,
            purchaser.name AS purchaser_name, ${supplierSql} AS supplier, po.created_at::text AS created_at,
            po.updated_at::text AS updated_at,
            (${productionPushedAtSql})::text AS pushed_at,
            ${includeTimeliness ? productionTimelinessEventsSql : 'NULL'} AS timeliness_events,
            CASE WHEN COALESCE(current_pq.ambiguous, false) THEN '关联工费记录不唯一' ELSE current_pq.contract_status END AS contract_status,
            current_pq.labor_status,
            po.cad_result, po.sample_result, po.remake_result, po.shipped, po.void_status,
            CASE WHEN po.payload->>'workflowEntry' = 'labor' THEN 'false' ELSE po.payload->>'needsCadConfirmation' END AS payload_needs_cad_confirmation,
            ${productionSalePriceSql} AS sale_price, ${productionSaleCurrencySql} AS sale_currency,
            ${productionSaleExchangeRateSql} AS sale_exchange_rate, ${productionSalePriceRmbSql} AS sale_price_rmb,
            CASE WHEN jsonb_typeof(po.payload->'productImages') = 'array' AND jsonb_array_length(po.payload->'productImages') > 0
                 THEN po.payload->'productImages' ELSE COALESCE(po.payload #> '{fields,产品图片}', '[]'::jsonb) END AS product_images,
            ${productionListExtraPayloadSql(input.access.canSeeSupplier, input.access.canSeeConfirmedLaborFee)} AS list_payload
       FROM ${productionListFromSql}
       ${businessRecordIdJoin('production_business', 'production', 'po.id')}
      WHERE ${conditions.join(' AND ')}${orderSql ? ` ORDER BY ${orderSql}` : ''}`,
    values,
  )
  const byId = new Map(result.rows.map((row) => [String(row.id), row]))
  if (input.recordIds.some((id) => !byId.has(id))) throw new ProductionCustomExportError('production_custom_export_record_forbidden', 403)
  const rows = orderSql ? result.rows : input.recordIds.map((id) => byId.get(id)!)
  return rows.map((row) => {
    const source = productionCustomExportSource(row)
    const recordAccess = productionRecordAccess(new Set(input.roles), input.access.actionKeys, input.unionId,
      typeof row.salesperson_union_id === 'string' ? row.salesperson_union_id : null, source.handlerUnionId, input.access.sameOwnerPolicy)
    const canSeeSupplier = input.access.baseCanSeeSupplier || Boolean(recordAccess.sameOwnerAccess)
    return productionCustomExportCells(source, input.fields, { canSeeSupplier, canSeeConfirmedLaborFee: input.access.canSeeConfirmedLaborFee })
  })
}

export async function registerProductionCustomExportRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get(PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH, async (request, reply) => {
    const auth = await authorize(request, reply, config, pool)
    if (!auth) return
    try {
      const result = await auth.pool.query<{ fields: unknown }>('SELECT fields FROM production_custom_export_preferences WHERE owner_union_id = $1', [auth.unionId])
      return { fields: storedFields(result.rows[0]?.fields, auth.access), available: productionCustomExportFields(auth.access.canSeeSupplier, auth.access.canSeeConfirmedLaborFee) }
    } catch (error) { return failed(request, reply, error, 'production_custom_export_unavailable') }
  })
  app.put(PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH, { bodyLimit: 16 * 1024 }, async (request, reply) => {
    const auth = await authorize(request, reply, config, pool)
    if (!auth) return
    const parsed = preferenceSchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'production_custom_export_fields_invalid' })
    try {
      const { fields } = parseProductionCustomExportFields(parsed.data.fields, auth.roles, auth.access)
      const result = await auth.pool.query<{ fields: unknown }>(
        'INSERT INTO production_custom_export_preferences (owner_union_id, fields) VALUES ($1, $2::jsonb) ON CONFLICT (owner_union_id) DO UPDATE SET fields = EXCLUDED.fields, updated_at = now() RETURNING fields',
        [auth.unionId, JSON.stringify(fields)],
      )
      return { fields: storedFields(result.rows[0]?.fields, auth.access) }
    } catch (error) {
      if (error instanceof ProductionCustomExportError) return reply.code(error.status).send({ error: error.code, requestId: request.id })
      return failed(request, reply, error, 'production_custom_export_unavailable')
    }
  })
  app.post(PRODUCTION_CUSTOM_EXPORT_PATH, async (request, reply) => {
    const auth = await authorize(request, reply, config, pool)
    if (!auth) return
    try {
      const parsed = parseProductionCustomExportBody(request.body, auth.roles, auth.access)
      const rows = await loadProductionCustomExportRows(auth.pool, config, { ...parsed, roles: auth.roles, unionId: auth.unionId, session: auth.session })
      const workbook = await createProductionCustomExportWorkbook({
        fields: parsed.fields, headers: parsed.fields.map(productionCustomExportLabel), rows,
        loadAttachment: (ref) => loadProductionCustomExportAttachment(auth.pool, config, ref),
        onImageFailure: (failure) => request.log.warn(failure, 'Production custom export image unavailable'),
      })
      return reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', `attachment; filename="production-custom-export.xlsx"; filename*=UTF-8''${encodeURIComponent(workbook.fileName)}`)
        .send(workbook.buffer)
    } catch (error) {
      if (error instanceof ProductionCustomExportError) return reply.code(error.status).send({ error: error.code, requestId: request.id })
      if (error instanceof ProductionExportOrderError) return reply.code(error.status).send({ error: error.code, requestId: request.id })
      if (error instanceof ProductionCustomExportTooLargeError) return reply.code(413).send({ error: 'production_custom_export_too_large', requestId: request.id })
      return failed(request, reply, error, 'production_custom_export_failed')
    }
  })
}
