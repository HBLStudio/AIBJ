import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { contractExportDenial, type ContractFileOperation } from '../../shared/contract-export-access.js'
import { loadContractExportFollowerNames } from './contract-export-people.js'
import { contractCanExport, contractJobRoles, loadVisibleContractRows, resolveContractRowsByRequestIds } from './contract-access.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { loadContractExportSupplierNotes } from './contract-export-notes.js'
import { createSupplierContractWorkbook, type ContractExportImage, type ContractExportImageRef } from './contract-export-workbook.js'
import { notifyProductionProcurementOrdered } from './production-order-notifications.js'
import { laborRelatedQuoteId, loadRelatedQuotes } from './labor-workspace-map.js'
import { payloadFieldText, payloadFields } from './new-quote-fields.js'
import { listSupplierRoster } from './purchaser-users.js'
import { createPurchaseWorkbook } from './purchase-export-workbook.js'
import { createUnifiedSupplierContractWorkbook } from './unified-contract-export-workbook.js'
import { toContractExportRecord, toPurchaseExportRecord } from './contract-export-mapping.js'
import { loadExportImage } from './contract-export-media.js'
import { finalizeContractExport } from './contract-export-commit.js'
import { ContractExportError } from './contract-export-errors.js'
import type { CollaborationImageApproval } from './supplier-collaboration-versioned-images.js'
export { ContractExportError } from './contract-export-errors.js'
export { toContractExportRecord, toPurchaseExportRecord } from './contract-export-mapping.js'
export { sameContractExportSnapshot } from './contract-export-commit.js'
export { contractExportUsesProductPackagingImages } from './contract-export-creation-images.js'

export const MAX_CONTRACT_EXPORT_RECORDS = 100

const exportSchema = z.object({
  recordIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_CONTRACT_EXPORT_RECORDS),
})
const imageApprovalSchema = z.object({
  attachmentId: z.string().regex(/^[a-f0-9]{64}$/),
  sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()
const issueSchema = exportSchema.extend({
  imagePolicy: z.enum(['approved', 'pending', 'none']).optional(),
  imageApprovals: z.record(z.string(), z.array(imageApprovalSchema).max(30)).optional(),
}).strict()

export type ContractExportMode = 'supplier-contract' | 'purchase'

export function contractExportMode(rows: Pick<LaborQueryRow, 'skip_labor_confirmation'>[]): ContractExportMode {
  return rows.length > 0 && rows.every((row) => row.skip_labor_confirmation === true)
    ? 'purchase'
    : 'supplier-contract'
}

export function parseContractExportBody(body: unknown) {
  const parsed = exportSchema.safeParse(body)
  if (parsed.success) return [...new Set(parsed.data.recordIds.map((id) => id.trim()).filter(Boolean))]
  const recordIds = body && typeof body === 'object' && Array.isArray((body as { recordIds?: unknown }).recordIds)
    ? (body as { recordIds: unknown[] }).recordIds
    : []
  if (recordIds.length > MAX_CONTRACT_EXPORT_RECORDS) throw new ContractExportError('contract_export_too_many', 400)
  throw new ContractExportError('contract_export_empty', 400)
}

export function parseContractIssueBody(body: unknown): {
  recordIds: string[]
  imagePolicy: 'approved' | 'pending' | 'none'
  imageApprovals: Record<string, CollaborationImageApproval[]>
} {
  const parsed = issueSchema.safeParse(body)
  if (!parsed.success) throw new ContractExportError('contract_export_empty', 400)
  return {
    recordIds: [...new Set(parsed.data.recordIds.map((id) => id.trim()).filter(Boolean))],
    imagePolicy: parsed.data.imagePolicy ?? 'pending',
    imageApprovals: parsed.data.imageApprovals ?? {},
  }
}

export function missingContractSuppliers(suppliers: string[], rosterNames: Iterable<string>) {
  const known = new Set([...rosterNames].map((name) => name.trim()).filter(Boolean))
  return [...new Set(suppliers.map((name) => name.trim()).filter((name) => name && !known.has(name)))]
}

export async function exportSupplierContracts(
  pool: Pool,
  config: AppConfig,
  input: {
    recordIds: string[]
    roles: Set<string>
    unionId: string
    userId: string
    actingAsRole?: string | null
    operation?: ContractFileOperation
    imagePolicy?: 'approved' | 'pending' | 'none'
    imageApprovals?: Record<string, CollaborationImageApproval[]>
    createWorkbook?: typeof createSupplierContractWorkbook
    createPurchaseWorkbook?: typeof createPurchaseWorkbook
    createUnifiedWorkbook?: typeof createUnifiedSupplierContractWorkbook
    loadImage?: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>
  },
) {
  if (!contractCanExport(input.roles)) throw new ContractExportError('contract_export_forbidden', 403)
  input = { ...input, roles: contractJobRoles(input.roles) }
  const operation = input.operation ?? 'export'
  const ids = [...new Set(input.recordIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) throw new ContractExportError('contract_export_empty', 400)
  if (ids.length > MAX_CONTRACT_EXPORT_RECORDS) throw new ContractExportError('contract_export_too_many', 400)
  const visible = await loadVisibleContractRows(pool, ids, input.roles as never, input.unionId)
  const resolved = resolveContractRowsByRequestIds(visible, ids)
  if (!resolved) throw new ContractExportError('contract_export_record_forbidden', 403)
  for (const row of resolved) {
    const denial = contractExportDenial(row.labor_status, row.contract_status, operation)
    if (denial) throw new ContractExportError(denial, 403)
  }
  if (resolved.some((row) => !String(payloadFieldText(payloadFields(row.fields).修改供应商) || row.supplier_name || '').trim())) {
    throw new ContractExportError('contract_supplier_required', 400)
  }
  const supplierNames = resolved.map((row) => String(payloadFieldText(payloadFields(row.fields).修改供应商) || row.supplier_name || '').trim())
  const supplierRoster = await listSupplierRoster(pool)
  if (missingContractSuppliers(supplierNames, supplierRoster.map((supplier) => supplier.name)).length) {
    throw new ContractExportError('contract_supplier_invalid', 400)
  }
  const supplierDueDays = new Map(supplierRoster.map((supplier) => [supplier.name.trim(), supplier.leadTimeDays]))
  const exportedAt = new Date()
  const relatedById = await loadRelatedQuotes(
    pool,
    resolved.flatMap((row) => [laborRelatedQuoteId(payloadFields(row.fields)), row.production_order_quote_record_id]),
  )
  const supplierNotesByRowId = await loadContractExportSupplierNotes(pool, resolved)
  const supplierRows = resolved.filter((row) => row.skip_labor_confirmation !== true)
  const purchaseRows = resolved.filter((row) => row.skip_labor_confirmation === true)
  const supplierFollowerNames = supplierRows.length
    ? await loadContractExportFollowerNames(pool, supplierRows, 'supplier-contract')
    : new Map<string, string>()
  const purchaseFollowerNames = purchaseRows.length
    ? await loadContractExportFollowerNames(pool, purchaseRows, 'purchase')
    : new Map<string, string>()
  const buildRelated = (row: LaborQueryRow) => {
    const relatedId = laborRelatedQuoteId(payloadFields(row.fields)) || row.production_order_quote_record_id
    const notes = supplierNotesByRowId.get(row.id)
    const related = relatedId ? relatedById.get(relatedId) ?? null : null
    return { related, notes }
  }
  const supplierRecords = supplierRows.map((row) => {
    const { related, notes } = buildRelated(row)
    const record = toContractExportRecord(row, related, notes?.text ?? '', notes?.images ?? [], supplierFollowerNames)
    return { ...record, supplierDueDays: supplierDueDays.get(record.supplier.trim()) }
  })
  const purchaseRecords = purchaseRows.map((row) => {
    const { related, notes } = buildRelated(row)
    const record = toPurchaseExportRecord(row, related, notes?.text ?? '', notes?.images ?? [], purchaseFollowerNames)
    return { ...record, supplierDueDays: supplierDueDays.get(record.supplier.trim()) }
  })
  const workbook = await (input.createUnifiedWorkbook ?? createUnifiedSupplierContractWorkbook)(
    supplierRecords,
    purchaseRecords,
    {
      exportedAt,
      loadImage: input.loadImage ?? ((attachment) => loadExportImage(pool, config, attachment)),
      includeImages: operation !== 'issue' || input.imagePolicy !== 'none',
      createSupplierWorkbook: input.createWorkbook,
      createPurchaseWorkbook: input.createPurchaseWorkbook,
    },
  )
  const issuedProductionRecordIds = await finalizeContractExport(pool, config, input, resolved, workbook, exportedAt, operation)
  // The transaction connection is returned before notification code uses the pool.
  for (const productionRecordId of issuedProductionRecordIds) {
    await notifyProductionProcurementOrdered(pool, config, {
      productionRecordId,
      actorUnionId: input.unionId,
    }).catch(() => undefined)
  }
  const first = resolved[0]!
  return { buffer: workbook.buffer, fileName: workbook.fileName, count: resolved.length, entityId: first.feishu_record_id || first.id }
}
