import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS, canExportProductionInventory } from '../../shared/production-inventory-export.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { applyProductionVisibility, getProductionWorkspaceRoles } from './production-order-access.js'
import { productionColumnFilterExpressions, productionBusinessRequirementsSql, productionFollowerRequirementsSql, productionListFromSql, productionListSkuSql } from './production-order-list-query.js'
import { productionAttachmentImages, productionPayloadObject, textField } from './production-order-fields.js'
import { createProductionInventoryWorkbook, type ProductionInventoryExportRow } from './production-inventory-export-workbook.js'
import type { ProductionInventoryImageRef } from './production-inventory-export-images.js'
import { downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { productionPushedAtSql } from './production-pushed-at.js'
import { productionExportListOrderSchema, productionExportOrderSql, ProductionExportOrderError } from './production-list-order.js'
import type { PermissionSession } from './permission-policies.js'
import type { ProductionExportListOrder } from '../../shared/production-export-order.js'

const exportSchema = z.object({
  recordIds: z.array(z.string().trim().min(1).max(200)).min(1).max(MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS),
  listOrder: productionExportListOrderSchema.optional(),
})

export class ProductionInventoryExportError extends Error {
  constructor(readonly code: string, readonly status: number, readonly details?: string) {
    super(code)
  }
}

export function parseProductionInventoryExportBody(body: unknown) {
  const result = exportSchema.safeParse(body)
  if (!result.success) throw new ProductionInventoryExportError('production_inventory_export_invalid', 400)
  return [...new Set(result.data.recordIds)]
}

type ExportQueryRow = {
  id: string
  sku: string | null
  business_requirements: string | null
  requirements: string | null
  supplier: string | null
  salesperson: string | null
  purchaser: string | null
  payload: unknown
}

function attachmentRefs(images: ReturnType<typeof productionAttachmentImages>): ProductionInventoryImageRef[] {
  return images.map((image) => ({ fileToken: image.fileToken, name: image.name }))
}

function orderQuantity(payload: unknown) {
  const raw = productionPayloadObject(payload).orderQuantity
  if (typeof raw !== 'number' && typeof raw !== 'string') return null
  if (typeof raw === 'string' && !/^[+]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(raw.trim())) return null
  const quantity = Number(raw)
  return Number.isFinite(quantity) && quantity >= 0 ? quantity : null
}

async function loadAttachment(pool: Pool, config: AppConfig, ref: ProductionInventoryImageRef) {
  try {
    const local = await readStoredFileAsset(pool, config, ref.fileToken)
    if (local?.buffer?.length) return local.buffer
    const remote = await downloadCachedFeishuMedia(config, ref.fileToken)
    return remote?.buffer?.length ? remote.buffer : null
  } catch {
    return null
  }
}

export async function loadProductionInventoryExportRows(pool: Pool, config: AppConfig, input: { recordIds: string[]; roles: Iterable<string>; unionId: string; session?: PermissionSession; listOrder?: ProductionExportListOrder }): Promise<ProductionInventoryExportRow[]> {
  if (!canExportProductionInventory(input.roles)) throw new ProductionInventoryExportError('production_inventory_export_forbidden', 403)
  const ids = parseProductionInventoryExportBody({ recordIds: input.recordIds })
  const conditions = [
    'po.deleted_at IS NULL',
    productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY),
    'po.id::text = ANY($1::text[])',
  ]
  const values: Array<string | number | string[]> = [ids]
  applyProductionVisibility(conditions, values, input.roles, input.unionId)
  const orderSql = await productionExportOrderSql({ pool, session: input.session ?? { userId: null, unionId: input.unionId }, roles: input.roles, listOrder: input.listOrder, values })
  const result = await pool.query<ExportQueryRow>(
    `SELECT po.id, ${productionPushedAtSql} AS pushed_at,
            ${productionListSkuSql} AS sku,
            ${productionFollowerRequirementsSql} AS requirements,
            ${productionBusinessRequirementsSql} AS business_requirements,
            ${productionColumnFilterExpressions.supplier.expression} AS supplier,
            sales.name AS salesperson, purchaser.name AS purchaser, po.payload
       FROM ${productionListFromSql}
      WHERE ${conditions.join(' AND ')}${orderSql ? ` ORDER BY ${orderSql}` : ''}`,
    values,
  )
  const byId = new Map(result.rows.map((row) => [row.id, row]))
  // Reject the whole batch if a selected record was deleted or is no longer visible.
  if (ids.some((id) => !byId.has(id))) throw new ProductionInventoryExportError('production_inventory_export_record_forbidden', 403)
  const resolved = orderSql ? result.rows : ids.map((id) => byId.get(id)!)
  return resolved.map((row) => ({
    businessRequirements: row.business_requirements?.trim() || '',
    businessNote: textField(productionPayloadObject(row.payload).remark),
    orderQuantity: orderQuantity(row.payload),
    sku: row.sku?.trim() || '', requirements: row.requirements?.trim() || '',
    supplier: row.supplier || '', salesperson: row.salesperson || '', purchaser: row.purchaser || '',
    productImages: attachmentRefs(productionAttachmentImages(row.id, row.payload, 'productImages', '产品图片', '产品图')),
    logoImages: attachmentRefs(productionAttachmentImages(row.id, row.payload, 'customerLogos', '客户logo', 'LOGO图')),
    cadImages: attachmentRefs(productionAttachmentImages(row.id, row.payload, 'cadImages', 'CAD图', 'CAD图')),
  }))
}

export async function registerProductionInventoryExportRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/production-workspace/inventory-export', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    try {
      const roles = await getProductionWorkspaceRoles(pool, session)
      if (!canExportProductionInventory(roles)) throw new ProductionInventoryExportError('production_inventory_export_forbidden', 403)
      const recordIds = parseProductionInventoryExportBody(request.body)
      const { listOrder } = exportSchema.parse(request.body)
      const rows = await loadProductionInventoryExportRows(pool, config, { recordIds, roles, unionId: session.unionId, session, listOrder })
      const result = await createProductionInventoryWorkbook(rows, new Date(), {
        loadAttachment: (ref) => loadAttachment(pool, config, ref),
        onImageFailure: (failure) => request.log.warn(failure, 'Production inventory export image unavailable'),
      })
      return reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', `attachment; filename="inventory-sku.xlsx"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`)
        .send(result.buffer)
    } catch (error) {
      if (error instanceof ProductionInventoryExportError || error instanceof ProductionExportOrderError) {
        return reply.code(error.status).send({ error: error.code, details: error instanceof ProductionInventoryExportError ? error.details : undefined, requestId: request.id })
      }
      request.log.error({ err: error }, 'Production inventory export failed')
      return reply.code(500).send({ error: 'production_inventory_export_failed', requestId: request.id })
    }
  })
}
