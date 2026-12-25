import { laborConfirmationFallback } from './labor-confirmation-values.js'
import type { Pool } from 'pg'
import {
  fieldDisplayTime,
  firstAssignedPerson,
  laborImages,
  payloadFieldText,
  payloadFields,
} from './new-quote-fields.js'
import { LABOR_EDITABLE_FIELDS } from './labor-fields.js'
import { laborProductionRequirements } from './labor-requirements.js'
export { laborProductionRequirements } from './labor-requirements.js'
import { laborWorkingMaterialStyle } from './labor-material.js'
import { moneyText } from './labor-money.js'
import { parseRecognitionResult } from '../../shared/recognition.js'
import { laborCastingWeightValue } from './labor-casting-weight.js'
import { laborBusinessNote } from './labor-business-note.js'
import type { QuoteDetailRow } from './quote-detail-rows.js'
import { legacyLaborDetailUrl } from '../../shared/legacy-quote.js'
import { legacyReadDetailUrl } from './legacy-record-links.js'
import { buildQuoteExportRow } from './quote-export-row.js'
import type { LaborQueryRow, QueueRow } from './labor-workspace-access.js'
import { isDirectDesignDevLaborEntry, isDirectDesignDevLaborSkuEditableEntry } from './labor-local-delete-policy.js'
import { laborOrderQuantity } from './labor-order-quantity.js'
export { laborOrderQuantity } from './labor-order-quantity.js'

export type RelatedQuoteSnapshot = {
  payload: unknown
  final_amount: string | number | null
  calculation_inputs?: unknown
  detail_rows?: unknown
  approved_at?: Date | string | null
  quoter_name?: string | null
}

function relatedCalculationForExport(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const record = value as Record<string, unknown>
  if (record.inputs && typeof record.inputs === 'object') return value
  if ('fields' in record || 'rows' in record) return { inputs: record, breakdown: {}, result: 0 }
  return value
}

function relatedDetailRows(value: unknown): QuoteDetailRow[] | undefined {
  return Array.isArray(value) ? value as QuoteDetailRow[] : undefined
}

export function laborQuotePriceDetails(
  related: RelatedQuoteSnapshot | null | undefined,
  storedQuoteInfo: string | null,
  fallbackQuoterName?: string | null,
) {
  if (!related?.payload) return storedQuoteInfo
  const relatedFields = payloadFields(related.payload)
  const calculationResult = related.final_amount == null || related.final_amount === ''
    ? null
    : String(related.final_amount)
  return buildQuoteExportRow({
    payload: related.payload,
    calculationInputs: relatedCalculationForExport(related.calculation_inputs),
    calculationResult,
    approvedAt: related.approved_at ?? null,
    quoterName: related.quoter_name || firstAssignedPerson(relatedFields.报价员)?.name || fallbackQuoterName || null,
    detailRows: relatedDetailRows(related.detail_rows),
  }).quoteDetails
}

export { payloadFieldText } from './new-quote-fields.js'

export function laborRelatedQuoteId(fields: Record<string, unknown>) {
  return payloadFieldText(fields.关联报价ID)
}

export function personDto(unionId: string | null, name: string | null) {
  return unionId ? { unionId, name: name ?? unionId } : null
}

export function laborImageRecordId(row: { feishu_record_id: string | null; id: string }) {
  return row.feishu_record_id || row.id
}

export function numericOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function payloadNumber(value: unknown): number | null {
  const raw = payloadFieldText(value)
  if (!raw) return null
  const parsed = Number(raw.replace(/,/g, '').replace(/[^\d.-]/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}

export function quoteInfoLabeledAmount(value: unknown, label: '预估成本' | '采购成本'): number | null {
  const raw = payloadFieldText(value)
  if (!raw) return null
  const match = raw.match(new RegExp(`${label}[:：]\\s*([0-9]+(?:\\.[0-9]+)?)`))
  if (!match) return null
  const parsed = Number(match[1])
  return Number.isFinite(parsed) ? parsed : null
}

export function quoteInfoEstimatedCost(value: unknown): number | null {
  return quoteInfoLabeledAmount(value, '预估成本')
}

export function quoteInfoPurchaseCost(value: unknown): number | null {
  return quoteInfoLabeledAmount(value, '采购成本')
}

export function mapLaborList(row: LaborQueryRow, imageBase = '/api/labor-fee-confirmations') {
  const fields = payloadFields(row.fields)
  const imageRecordId = laborImageRecordId(row)
  const productImages = laborImages(imageRecordId, fields.产品图, '产品图', imageBase)
  const packagingImages = laborImages(imageRecordId, fields.包装图, '包装图', imageBase)
  const listMaterialStyle = laborWorkingMaterialStyle({
    payloadFields: fields,
    relatedFields: { 材质: row.list_material, 款式: row.list_style },
  })
  return {
    id: row.id,
    productionQuoteId: row.production_quote_id,
    isDirectDesignDevEntry: isDirectDesignDevLaborEntry(row),
    businessId: row.business_id ?? null,
    feishuRecordId: row.feishu_record_id,
    legacyLaborId: row.legacy_labor_id ?? null,
    legacyLaborUrl: legacyReadDetailUrl('labor', row.legacy_labor_id, legacyLaborDetailUrl(process.env.LEGACY_QUOTE_PUBLIC_BASE_URL, row.legacy_labor_id)),
    productionRecordId: row.production_record_id,
    relatedQuoteId: laborRelatedQuoteId(fields),
    relatedQuoteBusinessId: row.related_quote_business_id ?? null,
    sku: payloadFieldText(fields.SKU),
    quantity: laborOrderQuantity(fields),
    productionRequirements: laborProductionRequirements(fields, {
      生产要求: row.list_production_requirements,
    }, row.labor_status),
    image: productImages[0]?.url ?? packagingImages[0]?.url ?? null,
    material: listMaterialStyle.material || payloadFieldText(fields.材质),
    style: listMaterialStyle.style || payloadFieldText(fields.款式),
    supplierName: payloadFieldText(fields.修改供应商) || row.supplier_name,
    supplierNotes: row.list_supplier_notes || null,
    orderType: row.list_order_type || null,
    laborType: row.labor_type,
    laborStatus: row.labor_status,
    contractStatus: row.contract_status,
    quoter: personDto(row.quoter_union_id, row.quoter_name),
    salesperson: firstAssignedPerson(row.list_salesperson, fields.业务员),
    purchaser: personDto(row.purchaser_union_id, row.purchaser_name),
    finalAmount: numericOrNull(row.final_price) ?? payloadNumber(laborConfirmationFallback(fields, '最终价格')),
    purchaseCost: numericOrNull(row.purchase_cost) ?? quoteInfoPurchaseCost(fields.报价信息),
    plateFee: payloadNumber(fields.业务报给客户的版费),
    finalPlateFee: row.legacy_labor_id ? numericOrNull(row.final_plate_fee) : numericOrNull(row.final_plate_fee) ?? payloadNumber(laborConfirmationFallback(fields, '最终版费')),
    sampleFee: numericOrNull(row.sample_fee),
    syncStatus: row.sync_status,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at,
    voidedAt: row.voided_at instanceof Date ? row.voided_at.toISOString() : fieldDisplayTime(row.voided_at),
    urgentAt: row.urgent_at ?? null,
  }
}

export function effectiveContractStatus(value: string | null | undefined) {
  const trimmed = value?.trim() ?? ''
  return trimmed && trimmed !== '未知' ? trimmed : '未下发'
}

export function effectiveLaborType(value: string | null | undefined) {
  return value?.trim() || '原始工费'
}

export function mapContractList(row: LaborQueryRow, workspaceStatus = row.contract_status) {
  const fields = payloadFields(row.fields)
  return {
    ...mapLaborList(row, '/api/supplier-contracts'),
    supplierCode: row.supplier_code ?? null,
    laborType: effectiveLaborType(row.labor_type),
    contractStatus: effectiveContractStatus(workspaceStatus),
    finalPrice: numericOrNull(row.final_price) ?? payloadNumber(laborConfirmationFallback(fields, '最终价格')),
    finalPlateFee: row.legacy_labor_id ? numericOrNull(row.final_plate_fee) : numericOrNull(row.final_plate_fee) ?? payloadNumber(laborConfirmationFallback(fields, '最终版费')),
    sampleFee: numericOrNull(row.sample_fee),
    ownerConfirmedAt: row.owner_confirmed_at instanceof Date
      ? row.owner_confirmed_at.toISOString()
      : fieldDisplayTime(row.owner_confirmed_at),
    exportedAt: fieldDisplayTime(fields.合同导出时间),
    voidedAt: row.voided_at instanceof Date ? row.voided_at.toISOString() : fieldDisplayTime(row.voided_at),
    hasLaborRecord: Boolean(row.labor_id) && row.skip_labor_confirmation !== true,
  }
}

export function mapLaborDetail(row: LaborQueryRow, related?: RelatedQuoteSnapshot | null, imageBase = '/api/labor-fee-confirmations') {
  const fields = payloadFields(row.fields)
  const relatedFields = payloadFields(related?.payload)
  const systemProduction = row.production_source_origin === 'local_production_order' && !row.legacy_labor_id
  const production = row.production_order_payload && typeof row.production_order_payload === 'object' && !Array.isArray(row.production_order_payload)
    ? row.production_order_payload as Record<string, unknown> : {}
  const value = (key: string) => payloadFieldText(fields[key]) ?? payloadFieldText(relatedFields[key])
  const quoteValue = (key: string) => payloadFieldText(relatedFields[key]) ?? payloadFieldText(fields[key])
  const recognition = parseRecognitionResult(relatedFields.识别结果) ?? {}
  const recognitionValue = (key: string) => payloadFieldText(recognition[key])
  const calculation = related?.calculation_inputs && typeof related.calculation_inputs === 'object' ? related.calculation_inputs as { inputs?: { fields?: Record<string, unknown>; rows?: unknown[] } } : null
  const calculationFields = calculation?.inputs?.fields ?? {}
  const materialStyle = laborWorkingMaterialStyle({ payloadFields: fields, relatedFields, calculationFields })
  return {
    ...mapLaborList(row, imageBase),
    recordScope: row.record_scope ?? 'regular',
    salesperson: firstAssignedPerson(relatedFields.业务员, fields.业务员),
    follower: firstAssignedPerson(fields.跟单员, relatedFields.跟单员),
    purchaser: personDto(row.purchaser_union_id, row.purchaser_name) ?? firstAssignedPerson(fields.采购员),
    productionRequirements: laborProductionRequirements(fields, relatedFields, row.labor_status),
    specification: Object.hasOwn(relatedFields, '规格') ? payloadFieldText(relatedFields.规格) ?? '' : quoteValue('规格') ?? recognitionValue('规格'),
    qualityRequirement: Object.hasOwn(relatedFields, '品质要求') ? payloadFieldText(relatedFields.品质要求) ?? '' : quoteValue('品质要求') ?? recognitionValue('品质要求'),
    customerName: quoteValue('客户名称'),
    semiFinishedWeight: quoteValue('半成品重量'),
    quoteQuantity: laborOrderQuantity(fields),
    quoteLink: quoteValue('链接') ?? quoteValue('报价链接'),
    salesPrice: systemProduction ? payloadFieldText(production.salePriceRmb) ?? payloadFieldText(production.salePrice) : quoteValue('销售价格'),
    customerPlateFee: systemProduction ? payloadFieldText(production.customerVersionFee) : quoteValue('业务报给客户的版费'),
    finalPrice: moneyText(row.final_price) ?? payloadFieldText(laborConfirmationFallback(fields, '最终价格')),
    finalPlateFee: row.legacy_labor_id ? moneyText(row.final_plate_fee) : moneyText(row.final_plate_fee) ?? payloadFieldText(laborConfirmationFallback(fields, '最终版费')),
    sampleFee: moneyText(row.sample_fee),
    modifiedSupplier: payloadFieldText(fields.修改供应商),
    supplierCode: row.supplier_code ?? null,
    laborFee: value('工费'),
    supplierPlateFee: value('给供应商的版费'),
    expectedWarehouseTime: fieldDisplayTime(fields.预计到仓库时间) ?? fieldDisplayTime(relatedFields.预计到仓库时间),
    orderType: value('订单类型'),
    followerNote: value('跟单备注'),
    businessNote: laborBusinessNote(row, relatedFields),
    quoteInfo: row.legacy_labor_id
      ? laborQuotePriceDetails(null, payloadFieldText(fields.报价信息), row.quoter_name)
      : laborQuotePriceDetails(related, quoteValue('报价信息'), row.quoter_name),
    relatedQuoteId: laborRelatedQuoteId(fields),
    relatedQuoteBusinessId: row.related_quote_business_id ?? null,
    material: materialStyle.material || null,
    style: materialStyle.style || null,
    silverPrice: payloadFieldText(calculationFields.银价) ?? quoteValue('银价'),
    goldPrice: payloadFieldText(calculationFields.足金金价) ?? payloadFieldText(calculationFields.金价) ?? quoteValue('金价'),
    castingWeight: payloadFieldText(laborCastingWeightValue(fields, relatedFields, calculationFields)) ?? '',
    gramWeight: payloadFieldText(fields.克重),
    designDevUpload: fields.设计开发上传 === true || payloadFieldText(fields.设计开发上传) === 'true',
    isDirectDesignDevSkuEditable: isDirectDesignDevLaborSkuEditableEntry(row),
    detailRows: calculation?.inputs?.rows ?? (Array.isArray(related?.detail_rows) ? related.detail_rows : []),
    createdAt: row.created_at ?? row.updated_at,
    editableFields: [...LABOR_EDITABLE_FIELDS],
    productImages: laborImages(laborImageRecordId(row), fields.产品图, '产品图', imageBase),
    packagingImages: laborImages(laborImageRecordId(row), fields.包装图, '包装图', imageBase),
    logoImages: laborImages(laborImageRecordId(row), fields.LOGO图, 'LOGO图', imageBase),
    cadImages: laborImages(laborImageRecordId(row), fields.CAD图, 'CAD图', imageBase),
    finalConfirmationImages: laborImages(laborImageRecordId(row), row.production_final_confirmation_images, '最终确认图片', imageBase),
  }
}

const relatedQuoteSelect = `q.payload, q.final_amount,
            (SELECT inputs FROM quote_calculations qc WHERE qc.quote_id = q.id ORDER BY qc.version DESC LIMIT 1) AS calculation_inputs,
            (SELECT rows FROM quote_detail_sets qd WHERE qd.quote_id = q.id ORDER BY qd.version DESC LIMIT 1) AS detail_rows,
            (SELECT a.created_at FROM audit_logs a
              WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.approve'
              ORDER BY a.created_at DESC, a.id DESC LIMIT 1) AS approved_at,
            (SELECT u.name FROM users u
              WHERE u.feishu_union_id = COALESCE(q.payload #>> '{fields,报价员,0,union_id}', q.payload #>> '{fields,报价员,0,id}')
                 OR u.name = q.payload #>> '{fields,报价员,0,name}'
              LIMIT 1) AS quoter_name`

export async function loadRelatedQuotes(pool: Pick<Pool, 'query'>, relatedIds: Array<string | null | undefined>) {
  const ids = [...new Set(relatedIds.map((id) => id?.trim()).filter((id): id is string => Boolean(id)))]
  const related = new Map<string, RelatedQuoteSnapshot>()
  if (!ids.length) return related
  const result = await pool.query<RelatedQuoteSnapshot & { feishu_record_id: string }>(
    `SELECT q.feishu_record_id, ${relatedQuoteSelect}
       FROM quotes q
      WHERE deleted_at IS NULL
        AND q.feishu_record_id = ANY($1::text[])`,
    [ids],
  )
  for (const row of result.rows) related.set(row.feishu_record_id, row)
  return related
}

export async function loadRelatedQuote(pool: Pick<Pool, 'query'>, relatedId: string | null) {
  if (!relatedId?.trim()) return null
  return (await loadRelatedQuotes(pool, [relatedId])).get(relatedId.trim()) ?? null
}

export function rowDto(row: QueueRow) {
  return {
    id: row.id,
    productionQuoteId: row.production_quote_id,
    businessId: row.business_id ?? null,
    feishuRecordId: row.feishu_record_id,
    productionRecordId: row.production_record_id,
    sku: payloadFieldText(row.sku),
    quantity: payloadFieldText(row.quantity),
    supplierName: row.supplier_name,
    laborType: row.labor_type,
    laborStatus: row.labor_status,
    contractStatus: row.contract_status,
    quoter: personDto(row.quoter_union_id, row.quoter_name),
    purchaser: personDto(row.purchaser_union_id, row.purchaser_name),
    finalAmount: row.final_amount === null ? null : Number(row.final_amount),
    syncStatus: row.sync_status,
    updatedAt: row.updated_at,
  }
}

export function matchesQuery(row: { sku: string | null; supplierName: string | null; feishuRecordId: string | null; productionRecordId: string | null; quoter: { name: string } | null; purchaser: { name: string } | null; productionRequirements?: string | null }, query: string) {
  if (!query) return true
  const haystack = [row.sku, row.supplierName, row.feishuRecordId, row.productionRecordId, row.quoter?.name, row.purchaser?.name, row.productionRequirements]
    .filter(Boolean).join(' ').toLocaleLowerCase()
  return haystack.includes(query.toLocaleLowerCase())
}

export function summary(records: Array<{ laborStatus?: string | null; contractStatus?: string | null }>, statusKey: 'laborStatus' | 'contractStatus') {
  const byStatus: Record<string, number> = {}
  for (const record of records) {
    const status = record[statusKey] ?? '未知'
    byStatus[status] = (byStatus[status] ?? 0) + 1
  }
  return { total: records.length, byStatus }
}

export function splitLaborStatusFilter(baseConditions: string[], baseValues: Array<string | string[]>, status: string) {
  const listConditions = [...baseConditions]
  const listValues = [...baseValues]
  if (status) {
    listValues.push(status)
    listConditions.push(`pq.labor_status = $${listValues.length}`)
  }
  return {
    listWhere: listConditions.join(' AND '),
    listValues,
    summaryWhere: baseConditions.join(' AND '),
    summaryValues: baseValues,
  }
}

export function summaryFromCounts(rows: Array<{ status: string | null; total: string | number }>, totalOverride?: number) {
  const byStatus: Record<string, number> = {}
  for (const row of rows) {
    byStatus[row.status ?? '未知'] = Number(row.total)
  }
  return { total: totalOverride ?? Object.values(byStatus).reduce((sum, value) => sum + value, 0), byStatus }
}

export function summaryFromContractCounts(rows: Array<{ status: string | null; total: string | number }>, totalOverride?: number) {
  const byStatus: Record<string, number> = {}
  let total = 0
  for (const row of rows) {
    const status = effectiveContractStatus(row.status)
    const count = Number(row.total)
    byStatus[status] = (byStatus[status] ?? 0) + count
    total += count
  }
  return { total: totalOverride ?? total, byStatus }
}
