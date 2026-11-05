import type { Pool } from 'pg'
import { calculateQuoteCost, normalizeQuoteCalculationRows, quoteCostFieldsWithDerivedWeight } from '../../shared/quote-calculation.js'
import { parseRecognitionResult } from '../../shared/recognition.js'
import { laborWorkingMaterialStyle } from './labor-material.js'
import { payloadFieldText, payloadFields } from './new-quote-fields.js'
import { hydrateStoredRows } from './quote-details.js'
import { calculateLoadedDetail } from './quote-detail-load.js'
import { allowedRowsForQuote } from './quote-detail-rows.js'
import { getQuoteByIdOrFeishu } from './quote-store.js'
import { laborCastingWeightValue } from './labor-casting-weight.js'

function firstFieldText(...values: unknown[]) {
  for (const value of values) {
    const text = payloadFieldText(value)
    if (text) return text
  }
  return undefined
}

export function laborSpecFields(laborFields: Record<string, unknown>, relatedPayload?: unknown, calculationFields: Record<string, unknown> = {}) {
  const relatedFields = payloadFields(relatedPayload)
  const castingWeight = laborCastingWeightValue(laborFields, relatedFields, calculationFields)
  const recognition = parseRecognitionResult(relatedFields.识别结果 ?? laborFields.识别结果) ?? {}
  const spec = firstFieldText(laborFields.规格)
    ?? (Object.hasOwn(relatedFields, '规格') ? payloadFieldText(relatedFields.规格) ?? '' : firstFieldText(recognition.规格))
  return {
    ...laborFields,
    ...(castingWeight !== undefined ? { 倒模重量: castingWeight } : {}),
    ...(spec !== undefined ? { 规格: spec } : {}),
    识别结果: laborFields.识别结果 ?? relatedFields.识别结果,
  }
}

export function shouldReadRelatedQuoteDetails(storedRows: unknown) {
  return !Array.isArray(storedRows) || storedRows.length === 0
}

export function withSemiFinishedWeightPayload(
  payload: unknown,
  weight: string,
): Record<string, unknown> & { fields: Record<string, unknown> } {
  const record = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
  const fields = record.fields && typeof record.fields === 'object' && !Array.isArray(record.fields)
    ? record.fields as Record<string, unknown>
    : {}
  return { ...record, fields: { ...fields, 半成品重量: weight } }
}

export async function loadLaborFeeDetailRows(
  pool: Pick<Pool, 'query'>,
  input: {
    relatedQuoteId: string | null
    laborFields: Record<string, unknown>
    storedRows: unknown
    material?: string
    style?: string
  },
) {
  if (shouldReadRelatedQuoteDetails(input.storedRows) && input.relatedQuoteId) {
    const quote = await getQuoteByIdOrFeishu(pool, input.relatedQuoteId)
    if (quote) {
      const details = await pool.query<{ rows: unknown; casting_fee_suppressed: boolean }>(
        'SELECT rows, casting_fee_suppressed FROM quote_detail_sets WHERE quote_id = $1', [quote.id],
      )
      const loaded = await calculateLoadedDetail(pool, quote, details.rows[0]?.rows ?? [], Boolean(details.rowCount), Boolean(details.rows[0]?.casting_fee_suppressed))
      const { material, style } = laborWorkingMaterialStyle({
        previewMaterial: input.material,
        previewStyle: input.style,
        relatedFields: payloadFields(quote.payload),
        payloadFields: input.laborFields,
      })
      const rows = allowedRowsForQuote(loaded.rows, { payload: { fields: { 材质: material, 款式: style } } })
      const costMaterial = material || loaded.calculation.inputs.material
      const normalizedRows = normalizeQuoteCalculationRows(rows)
      const calculation = calculateQuoteCost(
        costMaterial,
        quoteCostFieldsWithDerivedWeight(
          loaded.calculation.inputs.fields,
          costMaterial,
          style,
          normalizedRows,
          laborSpecFields(input.laborFields, quote.payload, loaded.calculation.inputs.fields),
        ),
        normalizedRows,
      )
      return { initialized: loaded.initialized, rows, calculation }
    }
  }
  const hydrated = await hydrateStoredRows(pool, Array.isArray(input.storedRows) ? input.storedRows : [])
  const { material, style } = laborWorkingMaterialStyle({
    previewMaterial: input.material,
    previewStyle: input.style,
    payloadFields: input.laborFields,
  })
  const quoteLike = { payload: { fields: { 材质: material, 款式: style } } }
  const rows = allowedRowsForQuote(hydrated, quoteLike)
  const normalizedRows = normalizeQuoteCalculationRows(rows)
  const calculation = calculateQuoteCost(
    material,
    quoteCostFieldsWithDerivedWeight(laborSpecFields(input.laborFields), material, style, normalizedRows),
    normalizedRows,
  )
  return { initialized: Array.isArray(input.storedRows) && input.storedRows.length > 0, rows, calculation }
}
