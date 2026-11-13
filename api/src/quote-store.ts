import { hasCastingWeight } from '../../shared/casting-rules.js'
import { formatMoneyNumber, roundDecimal } from '../../shared/decimal.js'
import { isKGoldPlainChainCatalogQuote } from '../../shared/k-gold-plain-chain.js'
import { legacyQuoteDetailUrl, quoteLegacySystemId } from '../../shared/legacy-quote.js'
import { legacyReadDetailUrl } from './legacy-record-links.js'
import { calculateCastingWeight, calculateSemiFinishedWeight, normalizeStoredCalculation, parseStoredCalculation, quoteRowAmount } from '../../shared/quote-calculation.js'
import { quoteCastingWeightValue } from '../../shared/quote-casting-weight.js'
import { quoteProductFieldValue } from '../../shared/quote-product-fields.js'
import { isTestRecord } from '../../shared/test-records.js'
import { GROUP_ALIASES } from './quote-detail-rows.js'
import { quotePayloadFields } from './quote-payload.js'
import { asIso, productImages, text } from './quote-store-formatters.js'
import { personUnionId } from './quote-store-records.js'
export { createLocalQuotes } from './quote-store-create.js'
export type { LocalQuoteProduct, QuoteCreationIdempotency, QuoteSubmitter } from './quote-store-create.js'
export { syncQuoteFromFeishu } from './quote-store-inbound-sync.js'
export { getQuoteByIdOrFeishu, pushLocalQuoteToFeishu, readLocalQuoteAsset, updateLocalQuoteFieldsInFeishu, updateLocalQuoteStatusInFeishu } from './quote-store-outbound.js'

export { normalizeQuoteImageMetadata } from './quote-store-formatters.js'
export { personName, personUnionId, preferPersonWithUnionId, quoteApprovalSyncFields, quoteStatusLabels, quoteStatusSyncFields, writeQuoteApprovalRecord, writeQuoteSaveRecord } from './quote-store-records.js'

export function quoteRowFromDb(row: { business_id?: string | null; feishu_record_id: string | null; id: string; owner_id?: string | null; status: string; payload: unknown; updated_at: Date; created_at?: Date; review_submitted_at?: Date | string | number | null; submit_review_at?: Date | string | number | null; urgent_at?: Date | string | number | null; approved_at?: Date | string | number | null; returned_at?: Date | string | number | null; submitted_by_name?: string | null; submitted_by_union_id?: string | null; submitted_by_avatar_url?: string | null; approved_by_name?: string | null; approved_by_union_id?: string | null; approved_by_avatar_url?: string | null; returned_by_name?: string | null; returned_by_union_id?: string | null; returned_by_avatar_url?: string | null; final_amount?: string | number | null; calculation_inputs?: unknown; calculation_result?: string | number | null; salesperson_union_id?: string | null; salesperson_user_name?: string | null; salesperson_avatar_url?: string | null; quoter_union_id?: string | null; quoter_user_name?: string | null; quoter_avatar_url?: string | null; recognition_viewed_at?: Date | string | number | null; order_status?: string | null; has_production_order?: boolean }, includeSensitive = false) {
  const fields = quotePayloadFields(row.payload)
  const status = ({ business_confirmation: '业务确认', quote_review: '报价审核', approved: '审核通过', returned: '退回业务' } as Record<string, string>)[row.status] ?? (text(fields.业务状态) || '业务确认')
  const images = productImages(row.id, row.feishu_record_id, fields.产品图片)
  const calculation = parseStoredCalculation(row.calculation_inputs)
  const calculationFields = calculation?.inputs.fields ?? {}
  const numeric = (value: unknown) => { const textValue = String(value ?? '').replace(/,/g, '').trim(); const parsed = Number(textValue); if (Number.isFinite(parsed)) return parsed; const match = textValue.match(/-?\d+(?:\.\d+)?/); return match ? Number(match[0]) : 0 }
  const numericOrNull = (value: unknown) => {
    const textValue = String(value ?? '').replace(/,/g, '').trim()
    if (!textValue) return null
    const parsed = Number(textValue)
    if (Number.isFinite(parsed)) return parsed
    const match = textValue.match(/-?\d+(?:\.\d+)?/)
    return match ? Number(match[0]) : null
  }
  const feeAmount = (value: unknown) => {
    const textValue = String(value ?? '').trim()
    if (!textValue || /^BF-\d+/i.test(textValue)) return null
    return numericOrNull(value)
  }
  const preferredFee = (...values: Array<number | null>) => {
    for (const value of values) {
      if (value != null && value !== 0) return value
    }
    return values.find((value) => value != null) ?? null
  }
  const rows = calculation?.inputs.rows ?? []
  const sourceFields = calculation ? calculationFields : fields
  const calculationMaterial = String(sourceFields.材质 ?? fields.材质 ?? '')
  const calculationStyle = String(sourceFields.款式 ?? fields.款式 ?? '')
  const catalogQuote = isKGoldPlainChainCatalogQuote(sourceFields) || isKGoldPlainChainCatalogQuote(fields)
  const semiFinishedWeight = catalogQuote
    ? 0
    : numericOrNull(sourceFields.半成品重量) ?? (calculation ? calculateSemiFinishedWeight(calculationMaterial, rows, sourceFields) : 0)
  const currentWeightFields = quoteCastingWeightValue(fields) === undefined ? sourceFields : fields
  const castingWeight = hasCastingWeight(String(fields.材质 ?? calculationMaterial), String(fields.款式 ?? calculationStyle)) ? calculateCastingWeight(currentWeightFields) : 0
  const hasWeightInput = Boolean(calculation || numericOrNull(sourceFields.半成品重量) !== null || numericOrNull(sourceFields.倒模重量) !== null || sourceFields.识别结果)
  const normalizedCalculation = calculation
    ? normalizeStoredCalculation(calculationMaterial, calculation, calculationFields)
    : null
  const rowTotal = (group: string) => {
    const groupRows = rows.filter((item) => (GROUP_ALIASES[item.groupKey] ?? item.groupKey) === group)
    if (!groupRows.length) return null
    return groupRows.reduce((sum, item) => sum + quoteRowAmount(item, calculationMaterial, sourceFields), 0)
  }
  const mapped = {
    recordScope: isTestRecord(row) ? 'test' as const : 'regular' as const,
    businessId: row.business_id ?? null,
    feishuRecordId: row.feishu_record_id,
    localId: row.id,
    item: `${text(fields.款式) || '待命名产品'} · ${text(fields.材质) || '新建产品'}`,
    style: text(fields.款式),
    customer: text(fields.客户名称) || '未填写',
    sku: text(fields.SKU),
    material: text(fields.材质),
    amount: row.final_amount == null ? '待计算' : `¥ ${formatMoneyNumber(numeric(row.final_amount))}`,
    status,
    orderStatus: typeof row.order_status === 'string' && row.order_status.trim() ? row.order_status.trim() : null,
    hasProductionOrder: typeof row.has_production_order === 'boolean' ? row.has_production_order : undefined,
    image: images[0]?.url ?? null,
    images,
    cadImages: productImages(row.id, row.feishu_record_id, fields.CAD图, 'CAD图'),
    submittedAt: row.created_at ?? row.updated_at,
    reviewSubmittedAt: row.review_submitted_at ?? row.submit_review_at ?? asIso(fields.业务提交时间) ?? null,
    urgentAt: asIso(row.urgent_at),
    approvedAt: row.approved_at ?? null,
    returnedAt: row.returned_at ?? null,
    submittedByName: row.submitted_by_name || null,
    submittedByUnionId: row.submitted_by_union_id || null,
    submittedByAvatarUrl: row.submitted_by_avatar_url || null,
    approvedByName: row.approved_by_name || null,
    approvedByUnionId: row.approved_by_union_id || null,
    approvedByAvatarUrl: row.approved_by_avatar_url || null,
    returnedByName: row.returned_by_name || null,
    returnedByUnionId: row.returned_by_union_id || null,
    returnedByAvatarUrl: row.returned_by_avatar_url || null,
    totalWeight: hasWeightInput ? roundDecimal(semiFinishedWeight + castingWeight) : null,
    purchaseCost: row.calculation_result != null && numeric(row.calculation_result) !== 0
      ? formatMoneyNumber(numeric(row.calculation_result))
      : normalizedCalculation ? formatMoneyNumber(normalizedCalculation.result)
      : row.calculation_result == null ? null : formatMoneyNumber(numeric(row.calculation_result)),
    description: text(fields.产品描述),
    salesperson: row.salesperson_user_name || text(fields.业务员) || null,
    salespersonUnionId: row.salesperson_union_id || null,
    salespersonAvatarUrl: row.salesperson_avatar_url || null,
    quoter: row.quoter_user_name || text(fields.报价员) || null,
    quoterUnionId: row.quoter_union_id || personUnionId(fields.报价员),
    quoterAvatarUrl: row.quoter_avatar_url || null,
    recognitionStatus: text(fields.识别状态) || null,
    recognitionStartedAt: asIso(fields.识别开始时间),
    recognitionCompletedAt: asIso(fields.识别完成时间),
    recognitionViewedAt: asIso(row.recognition_viewed_at),
    recognitionResult: text(fields.识别结果) || null,
    castingWeight: text(quoteCastingWeightValue(fields)),
    specification: text(quoteProductFieldValue(fields, '规格')),
    qualityRequirement: text(quoteProductFieldValue(fields, '品质要求')),
    legacySystemId: quoteLegacySystemId(fields) || null,
    legacyQuoteUrl: legacyReadDetailUrl('quote', quoteLegacySystemId(fields), legacyQuoteDetailUrl(process.env.LEGACY_QUOTE_PUBLIC_BASE_URL, quoteLegacySystemId(fields))),
  }
  if (includeSensitive) {
    const silverPrice = numericOrNull(sourceFields.银价) ?? numericOrNull(fields.银价)
    const goldPrice = numericOrNull(sourceFields.足金金价) ?? numericOrNull(fields.足金金价)
    const plateFee = preferredFee(rowTotal('版费'), feeAmount(calculation?.breakdown.版费), feeAmount(sourceFields.版费), feeAmount(fields.版费))
    const drawingFee = preferredFee(rowTotal('画图费'), feeAmount(sourceFields.画图费), feeAmount(fields.画图费))
    return { ...mapped,
      silverPrice,
      goldPrice,
      plateFee,
      drawingFee,
      metalPrice: {
        silverPrice,
        goldPrice,
      },
      designFees: {
        plateFee,
        drawingFee,
      },
    }
  }
  return mapped
}
