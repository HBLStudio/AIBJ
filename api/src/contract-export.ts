import { contractExportImageGroups } from './contract-export-creation-images.js'
import { contractExportFollowerName, loadContractExportFollowerNames } from './contract-export-people.js'
export { contractExportUsesProductPackagingImages } from './contract-export-creation-images.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES } from '../../shared/upload-limits.js'
import { downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { contractExportDenial } from '../../shared/contract-export-access.js'
import {
  CONTRACT_ISSUE_STATUSES,
  applyContractVisibility,
  effectiveContractStatus,
  loadVisibleContractRows,
  resolveContractRowsByRequestIds,
} from './contract-access.js'
import { loadContractExportSupplierNotes, withSilverInventoryRemark } from './contract-export-notes.js'
import {
  createSupplierContractWorkbook,
  type ContractExportImage,
  type ContractExportImageRef,
  type ContractExportRecord,
} from './contract-export-workbook.js'
import {
  insertContractExportArchive,
  persistContractExportFile,
} from './contract-export-records.js'
import { insertContractSaveRecord } from './contract-save-records.js'
import { insertNewQuoteFieldUpdate } from './labor-outbox.js'
import { applyProductionContractExportStatus, enqueueProductionOrderFieldUpdate } from './production-order-actions.js'
import { notifyProductionProcurementOrdered } from './production-order-notifications.js'
import { productionProcurementOrderedAtFields } from './production-order-fields.js'
import { lockProductionOrdersByQuoteIds } from './production-labor-entry.js'
import { contractFromSql } from './labor-list-query.js'
import { contractExportWeightFields } from './contract-export-weights.js'
import { laborRelatedCalculationFields } from './labor-material.js'
import { getGoldValueRule, isGoldMaterial } from '../../shared/quote-calculation.js'
import { getKGoldPlainChainFineness, parseKGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain.js'
import {
  laborRelatedQuoteId,
  loadRelatedQuotes,
  mapLaborDetail,
  numericOrNull,
  payloadNumber,
  type RelatedQuoteSnapshot,
} from './labor-workspace-map.js'
import { displayProductionOrderType, parseMaybeJson, payloadFieldText, payloadFields } from './new-quote-fields.js'
import { normalizeQuoteImageMetadata } from './quote-store-formatters.js'
import { contractBusinessIdJoinSql, contractSelect, relatedQuoteBusinessJoinSql, type LaborQueryRow } from './labor-workspace-access.js'
import { listSupplierRoster } from './purchaser-users.js'
import { createPurchaseWorkbook, type PurchaseExportRecord } from './purchase-export-workbook.js'
import { createUnifiedSupplierContractWorkbook } from './unified-contract-export-workbook.js'

export const MAX_CONTRACT_EXPORT_RECORDS = 100

const exportSchema = z.object({
  recordIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_CONTRACT_EXPORT_RECORDS),
})

export class ContractExportError extends Error {
  readonly status: number

  constructor(code: string, status: number) {
    super(code)
    this.name = 'ContractExportError'
    this.status = status
  }
}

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

export function missingContractSuppliers(suppliers: string[], rosterNames: Iterable<string>) {
  const known = new Set([...rosterNames].map((name) => name.trim()).filter(Boolean))
  return [...new Set(suppliers.map((name) => name.trim()).filter((name) => name && !known.has(name)))]
}

function attachmentRefs(value: unknown): ContractExportImageRef[] {
  return normalizeQuoteImageMetadata(parseMaybeJson(value)).flatMap((attachment) => {
    const fileToken = String(
      attachment.file_token ?? attachment.attachmentToken ?? attachment.id ?? attachment.asset_id ?? '',
    ).trim()
    if (!fileToken) return []
    return [{
      fileToken,
      name: typeof attachment.name === 'string' ? attachment.name : undefined,
      ...(typeof attachment.extra === 'string' ? { extra: attachment.extra } : {}),
    }]
  })
}

function uniqueAttachmentRefs(
  groups: Array<{ value: unknown; kind: NonNullable<ContractExportImageRef['kind']> }>,
): ContractExportImageRef[] {
  const seen = new Set<string>()
  const refs: ContractExportImageRef[] = []
  for (const group of groups) {
    for (const ref of attachmentRefs(group.value)) {
      if (seen.has(ref.fileToken)) continue
      seen.add(ref.fileToken)
      refs.push({ ...ref, kind: group.kind })
    }
  }
  return refs
}

function numberOrZero(...values: Array<number | string | null | undefined>): number {
  for (const value of values) {
    const parsed = typeof value === 'number' || typeof value === 'string' ? numericOrNull(value) : null
    if (parsed !== null) return parsed
  }
  return 0
}

function productionOrderFields(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return { ...(value as Record<string, unknown>), ...payloadFields(value) }
}

function systemProductionFinalConfirmationImages(row: Pick<LaborQueryRow, 'production_source_origin' | 'legacy_labor_id' | 'production_order_payload'>) {
  if (row.production_source_origin !== 'local_production_order' || row.legacy_labor_id) return []
  const productionFields = productionOrderFields(row.production_order_payload)
  return uniqueAttachmentRefs([{ value: productionFields.finalConfirmationImages, kind: 'cad' }])
}

export function toContractExportRecord(
  row: LaborQueryRow,
  related?: RelatedQuoteSnapshot | null,
  supplierNotes = '',
  supplierNoteImages: ContractExportImageRef[] = [],
  followerNames?: ReadonlyMap<string, string>,
): ContractExportRecord {
  const fields = payloadFields(row.fields)
  const detail = mapLaborDetail(row, related)
  const laborFee = numberOrZero(row.final_price, payloadNumber(fields.工费))
  const versionFee = numberOrZero(row.final_plate_fee, row.legacy_labor_id ? null : payloadNumber(fields.给供应商的版费))
  const quantity = numberOrZero(payloadNumber(fields.数量), payloadFieldText(fields.数量))
  const finalConfirmationImages = systemProductionFinalConfirmationImages(row)
  return {
    material: detail.material ?? '',
    supplier: payloadFieldText(fields.修改供应商) || row.supplier_name || '',
    sku: payloadFieldText(fields.SKU) ?? '',
    productionRequirements: detail.productionRequirements ?? '',
    quantity,
    laborFee,
    versionFee,
    orderType: displayProductionOrderType(fields.订单类型),
    handler: contractExportFollowerName(row, 'supplier-contract', followerNames),
    quoteNotes: withSilverInventoryRemark(detail.productionRequirements, supplierNotes),
    cadImages: finalConfirmationImages.length ? finalConfirmationImages : uniqueAttachmentRefs(
      contractExportImageGroups(fields, detail.material ?? '', Boolean(detail.designDevUpload)),
    ),
    supplierRemarkImages: supplierNoteImages,
    ...contractExportWeightFields({
      material: detail.material ?? '',
      quantity,
      castingWeight: detail.castingWeight,
      semiFinishedWeight: detail.semiFinishedWeight,
      calculationSemiFinishedWeight: laborRelatedCalculationFields(related).半成品重量,
      detailRows: detail.detailRows,
    }),
  }
}

function numberOrEmpty(...values: unknown[]): number | '' {
  for (const value of values) {
    const parsed = numericOrNull(value)
    if (parsed !== null) return parsed
  }
  return ''
}

function calculationRecord(related: RelatedQuoteSnapshot | null | undefined) {
  return related?.calculation_inputs && typeof related.calculation_inputs === 'object' && !Array.isArray(related.calculation_inputs)
    ? related.calculation_inputs as Record<string, unknown>
    : {}
}

function calculationBreakdownNumber(related: RelatedQuoteSnapshot | null | undefined, key: string) {
  const breakdown = calculationRecord(related).breakdown
  return breakdown && typeof breakdown === 'object' && !Array.isArray(breakdown)
    ? numericOrNull((breakdown as Record<string, unknown>)[key])
    : null
}

function purchaseFollowerSku(fields: Record<string, unknown>, productionFields: Record<string, unknown>) {
  return payloadFieldText(productionFields['SKU(跟单提供)'])
    || payloadFieldText(productionFields['SKU（跟单提供）'])
    || payloadFieldText(productionFields['SKU(跟单填写)'])
    || payloadFieldText(productionFields['SKU（跟单填写）'])
    || payloadFieldText(productionFields.followerSku)
    || payloadFieldText(fields['SKU(跟单提供)'])
    || payloadFieldText(fields['SKU（跟单提供）'])
    || ''
}

function purchaseFollowerRequirements(fields: Record<string, unknown>, productionFields: Record<string, unknown>) {
  return payloadFieldText(productionFields['生产要求（跟单填写）'])
    || payloadFieldText(productionFields['生产要求(跟单填写)'])
    || payloadFieldText(productionFields.followerRequirements)
    || payloadFieldText(fields['生产要求（跟单填写）'])
    || payloadFieldText(fields['生产要求(跟单填写)'])
    || ''
}

export function toPurchaseExportRecord(
  row: LaborQueryRow,
  related?: RelatedQuoteSnapshot | null,
  supplierNotes = '',
  supplierNoteImages: ContractExportImageRef[] = [],
  followerNames?: ReadonlyMap<string, string>,
): PurchaseExportRecord {
  const base = toContractExportRecord(row, related, supplierNotes, supplierNoteImages)
  const fields = payloadFields(row.fields)
  const productionFields = productionOrderFields(row.production_order_payload)
  const detail = mapLaborDetail(row, related)
  const calculationFields = laborRelatedCalculationFields(related)
  const material = detail.material || payloadFieldText(productionFields.材质) || payloadFieldText(fields.材质) || ''
  const castingWeight = numericOrNull(detail.castingWeight) ?? numericOrNull(calculationFields.倒模重量)
  const semiFinishedWeight = numericOrNull(detail.semiFinishedWeight) ?? numericOrNull(calculationFields.半成品重量)
  const totalWeight = castingWeight == null && semiFinishedWeight == null
    ? ''
    : (castingWeight ?? 0) + (semiFinishedWeight ?? 0)
  const goldRule = getGoldValueRule(material)
  const snapshot = parseKGoldPlainChainSnapshot(calculationFields.上架款K金素链)
  const fineness = getKGoldPlainChainFineness(material) ?? goldRule?.fineness ?? null
  const loss = numericOrNull(calculationFields.损耗) ?? snapshot?.损耗 ?? goldRule?.loss ?? null
  const finalConfirmationImages = systemProductionFinalConfirmationImages(row)
  const cadImages = finalConfirmationImages.length
    ? finalConfirmationImages
    : [productionFields.CAD图, productionFields.cadImages, fields.CAD图]
      .map((value) => uniqueAttachmentRefs([{ value, kind: 'cad' }]))
      .find((images) => images.length > 0)
      ?? [productionFields.产品图, productionFields.productImages, fields.产品图]
        .map((value) => uniqueAttachmentRefs([{ value, kind: 'product' }]))
        .find((images) => images.length > 0)
      ?? []
  const purchaseRecord = {
    material,
    supplier: base.supplier,
    followerSku: row.labor_status === '审核通过'
      ? payloadFieldText(fields.SKU) ?? ''
      : purchaseFollowerSku(fields, productionFields),
    followerRequirements: row.labor_status === '审核通过'
      ? detail.productionRequirements ?? ''
      : purchaseFollowerRequirements(fields, productionFields),
    quantity: base.quantity,
    silverPrice: numberOrEmpty(detail.silverPrice, calculationFields.银价),
    laborFee: base.laborFee,
    handler: contractExportFollowerName(row, 'purchase', followerNames),
    quoteNotes: withSilverInventoryRemark(
      row.labor_status === '审核通过' ? detail.productionRequirements : purchaseFollowerRequirements(fields, productionFields),
      supplierNotes,
    ),
    cadImages,
    goldWeight: isGoldMaterial(material) ? totalWeight : '',
    totalGoldWeight: isGoldMaterial(material) && typeof totalWeight === 'number' ? totalWeight * base.quantity : '',
    fineness: isGoldMaterial(material) ? material : '',
    goldPrice: isGoldMaterial(material) ? numberOrEmpty(detail.goldPrice, calculationFields.足金金价, calculationFields.金价) : '',
    chainLossToGold: isGoldMaterial(material) && fineness != null && loss != null ? fineness * loss : '',
    supplementFee: isGoldMaterial(material) ? (calculationBreakdownNumber(related, '补口费') ?? numberOrEmpty(calculationFields.补口费)) : '',
    singleTotalPrice: isGoldMaterial(material) ? (numericOrNull(calculationRecord(related).result) ?? numericOrNull(related?.final_amount) ?? '') : '',
  } satisfies PurchaseExportRecord
  return purchaseRecord
}

export function sameContractExportSnapshot(previous: LaborQueryRow[], locked: LaborQueryRow[]) {
  if (previous.length !== locked.length) return false
  const lockedById = new Map(locked.map((row) => [row.id, row]))
  return previous.every((row) => {
    const next = lockedById.get(row.id)
    return Boolean(next && !contractExportDenial(next.labor_status, next.contract_status)
      && effectiveContractStatus(next.contract_status) === effectiveContractStatus(row.contract_status)
      && (next.skip_labor_confirmation === true) === (row.skip_labor_confirmation === true))
  })
}

function exportableImageBuffer(buffer: Buffer | undefined | null) {
  if (!buffer?.length || buffer.byteLength > MAX_FEISHU_MEDIA_DOWNLOAD_BYTES) return null
  return buffer
}

async function loadExportImage(
  pool: Pool,
  config: AppConfig,
  attachment: ContractExportImageRef,
): Promise<ContractExportImage | null> {
  try {
    const local = await readStoredFileAsset(pool, config, attachment.fileToken)
    if (local) {
      const localBuffer = exportableImageBuffer(local.buffer)
      if (localBuffer) {
        return { buffer: localBuffer, contentType: local.contentType, name: attachment.name ?? local.filename }
      }
    }
    const media = await downloadCachedFeishuMedia(config, attachment.fileToken, attachment.extra)
    const remoteBuffer = exportableImageBuffer(media?.buffer)
    if (!remoteBuffer || !media) return null
    return { buffer: remoteBuffer, contentType: media.contentType, name: attachment.name }
  } catch {
    return null
  }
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
    createWorkbook?: typeof createSupplierContractWorkbook
    createPurchaseWorkbook?: typeof createPurchaseWorkbook
    createUnifiedWorkbook?: typeof createUnifiedSupplierContractWorkbook
    loadImage?: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>
  },
) {
  const ids = [...new Set(input.recordIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) throw new ContractExportError('contract_export_empty', 400)
  if (ids.length > MAX_CONTRACT_EXPORT_RECORDS) throw new ContractExportError('contract_export_too_many', 400)
  const visible = await loadVisibleContractRows(pool, ids, input.roles as never, input.unionId)
  const resolved = resolveContractRowsByRequestIds(visible, ids)
  if (!resolved) throw new ContractExportError('contract_export_record_forbidden', 403)
  for (const row of resolved) {
    const denial = contractExportDenial(row.labor_status, row.contract_status)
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
      createSupplierWorkbook: input.createWorkbook,
      createPurchaseWorkbook: input.createPurchaseWorkbook,
    },
  )
  const writtenPaths: string[] = []
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await lockProductionOrdersByQuoteIds(client, resolved.map((row) => row.production_quote_id))
    const conditions = [
      'c.id = ANY($1::uuid[])',
      'pq.deleted_at IS NULL',
      'c.deleted_at IS NULL',
      "pq.labor_status = '审核通过'",
    ]
    const values: Array<string | number | string[]> = [resolved.map((row) => row.id)]
    applyContractVisibility(conditions, values, input.roles as never, input.unionId)
    const locked = await client.query<LaborQueryRow>(
      `SELECT ${contractSelect}
         FROM ${contractFromSql}
         ${contractBusinessIdJoinSql}
         ${relatedQuoteBusinessJoinSql}
        WHERE ${conditions.join(' AND ')}
        FOR UPDATE OF pq, c`,
      values,
    )
    if (!sameContractExportSnapshot(resolved, locked.rows)) {
      throw new ContractExportError('contract_export_failed', 409)
    }
    const exportId = crypto.randomUUID()
    const persisted = await persistContractExportFile(config, {
      exportId,
      buffer: workbook.buffer,
    })
    writtenPaths.push(persisted.absolutePath)
    await insertContractExportArchive(client, {
      exportId,
      actorId: input.userId,
      actingAsRole: input.actingAsRole ?? null,
      fileName: workbook.fileName,
      recordCount: resolved.length,
      exportedAt,
      asset: persisted,
    })
    const issueFields = { 合同状态: '已下发', 合同导出时间: exportedAt.getTime() }
    const issuedProductionRecordIds: string[] = []
    for (const row of resolved) {
      const previousStatus = effectiveContractStatus(row.contract_status)
      const issue = CONTRACT_ISSUE_STATUSES.has(previousStatus)
      const nextStatus = issue ? '已下发' : previousStatus
      if (issue) {
        await client.query(
          `UPDATE production_quotes
              SET contract_status = $2,
                  payload = jsonb_set(
                    COALESCE(payload, '{}'::jsonb),
                    '{fields}',
                    COALESCE(payload->'fields', '{}'::jsonb) || $3::jsonb,
                    true
                  ),
                  sync_status = CASE WHEN $4::boolean THEN 'pending' ELSE sync_status END
            WHERE id = $1`,
          [row.production_quote_id, nextStatus, JSON.stringify(issueFields), Boolean(row.feishu_record_id)],
        )
        await client.query(
          `UPDATE supplier_contracts SET status = $2, sync_status = CASE WHEN $3::boolean THEN 'pending' ELSE sync_status END WHERE id = $1`,
          [row.id, nextStatus, Boolean(row.feishu_record_id)],
        )
        await insertNewQuoteFieldUpdate(client, {
          laborId: row.labor_id,
          contractId: row.id,
          productionQuoteId: row.production_quote_id,
          recordId: row.feishu_record_id ?? '',
          fields: issueFields,
        })
        await enqueueProductionOrderFieldUpdate(client, {
          recordId: row.production_record_id,
          fields: productionProcurementOrderedAtFields(exportedAt),
        })
        await applyProductionContractExportStatus(client, row.production_record_id)
        if (row.production_record_id) issuedProductionRecordIds.push(row.production_record_id)
      }
      await client.query(
        `INSERT INTO contract_export_items
           (export_id, contract_id, production_quote_id, feishu_record_id, previous_status, next_status)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [exportId, row.id, row.production_quote_id, row.feishu_record_id, previousStatus, nextStatus],
      )
      await client.query(
        `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, 'contract.export', 'supplier_contract', $3, $4, $5, 'web')`,
        [
          input.userId,
          input.actingAsRole ?? null,
          row.id,
          { status: previousStatus },
          { status: nextStatus, exportId, fileName: workbook.fileName },
        ],
      )
      await insertContractSaveRecord(client, {
        contractId: row.id,
        actorId: input.userId,
        action: 'contract.export.save',
        beforeValue: { status: previousStatus },
        afterValue: { status: nextStatus, exportId, fileName: workbook.fileName },
      })
    }
    await client.query('COMMIT')
    for (const productionRecordId of issuedProductionRecordIds) {
      await notifyProductionProcurementOrdered(pool, config, {
        productionRecordId,
        actorUnionId: input.unionId,
      })
    }
    const first = resolved[0]!
    return {
      buffer: workbook.buffer,
      fileName: workbook.fileName,
      count: resolved.length,
      entityId: first.feishu_record_id || first.id,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    await Promise.all(writtenPaths.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    if (error instanceof ContractExportError) throw error
    const code = error instanceof Error ? error.message : ''
    if (code === 'contract_template_missing' || code === 'contract_export_empty') {
      throw new ContractExportError(code, code === 'contract_export_empty' ? 400 : 500)
    }
    throw new ContractExportError('contract_export_failed', 500)
  } finally {
    client.release()
  }
}

