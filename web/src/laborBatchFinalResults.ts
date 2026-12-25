import type { LaborBatchResultItem } from './laborBatchResults'
import { LABOR_BATCH_FINAL_RESULTS_MAX } from '../../shared/labor-actions'
import { decimalInputError, isNonnegativeDecimal } from './decimalValidation'

export type LaborBatchDeltaOperation = 'add' | 'sub'

export type LaborBatchFinalResultsValues = {
  supplier?: string
  finalPrice?: string
  finalPlateFee?: string
  sampleFee?: string
  finalPriceOperation?: LaborBatchDeltaOperation
  finalPlateFeeOperation?: LaborBatchDeltaOperation
  sampleFeeOperation?: LaborBatchDeltaOperation
}

export type LaborBatchFinalResultsBody = {
  recordIds: string[]
  supplier?: string
  finalPrice?: number
  finalPlateFee?: number
  sampleFee?: number
  operation?: LaborBatchDeltaOperation
}

export function toggleLaborBatchDelta(
  current: LaborBatchDeltaOperation | null,
  next: LaborBatchDeltaOperation,
): LaborBatchDeltaOperation | null {
  return current === next ? null : next
}

export function laborBatchAmountError(value: string | undefined, operation?: LaborBatchDeltaOperation | null) {
  const trimmed = value?.trim()
  if (!trimmed) return null
  if (!isNonnegativeDecimal(trimmed)) return decimalInputError
  if (Number(trimmed) >= 10 ** 16) return '金额过大，请核对金额。'
  if (operation && Number(trimmed) === 0) return '增加或减少的金额必须大于 0。'
  return null
}

function parsedField(
  value: string | undefined,
  operation: LaborBatchDeltaOperation | undefined,
): { amount: number; operation?: LaborBatchDeltaOperation } | null {
  const trimmed = value?.trim() ?? ''
  if (!trimmed) return null
  const amount = Number(trimmed)
  if (!Number.isFinite(amount)) return null
  if (operation) {
    if (!(amount > 0)) return null
    return { amount, operation }
  }
  if (amount < 0) return null
  return { amount }
}

export function laborBatchFinalResultsBodies(
  values: LaborBatchFinalResultsValues,
  recordIds: string[],
): LaborBatchFinalResultsBody[] {
  if (!recordIds.length || recordIds.length > LABOR_BATCH_FINAL_RESULTS_MAX) return []
  if (laborBatchAmountError(values.finalPrice, values.finalPriceOperation)
    || laborBatchAmountError(values.finalPlateFee, values.finalPlateFeeOperation)
    || laborBatchAmountError(values.sampleFee, values.sampleFeeOperation)) return []
  const supplier = values.supplier?.trim() || null
  const fields: Array<['finalPrice' | 'finalPlateFee' | 'sampleFee', { amount: number; operation?: LaborBatchDeltaOperation } | null]> = [
    ['finalPrice', parsedField(values.finalPrice, values.finalPriceOperation)],
    ['finalPlateFee', parsedField(values.finalPlateFee, values.finalPlateFeeOperation)],
    ['sampleFee', parsedField(values.sampleFee, values.sampleFeeOperation)],
  ]
  const present = fields.filter((entry): entry is ['finalPrice' | 'finalPlateFee' | 'sampleFee', { amount: number; operation?: LaborBatchDeltaOperation }] => Boolean(entry[1]))
  if (!present.length) return supplier ? [{ recordIds, supplier }] : []
  const grouped = new Map<LaborBatchDeltaOperation | 'set', LaborBatchFinalResultsBody>()
  for (const [key, field] of present) {
    const opKey = field.operation ?? 'set'
    const existing = grouped.get(opKey)
    if (existing) {
      existing[key] = field.amount
    } else {
      grouped.set(opKey, {
        recordIds,
        [key]: field.amount,
        ...(field.operation ? { operation: field.operation } : {}),
      })
    }
  }
  const bodies = [...grouped.values()]
  if (supplier && bodies[0]) bodies[0] = { ...bodies[0], supplier }
  return bodies
}

export function canConfirmLaborBatchFinalResults(values: LaborBatchFinalResultsValues) {
  return laborBatchFinalResultsBodies(values, ['x']).length > 0
}

export function mergeLaborBatchFieldResults(batches: LaborBatchResultItem[][]): LaborBatchResultItem[] {
  const byId = new Map<string, LaborBatchResultItem>()
  for (const batch of batches) {
    for (const item of batch) {
      const prev = byId.get(item.recordId)
      if (!prev || (prev.ok && !item.ok)) byId.set(item.recordId, item)
    }
  }
  return [...byId.values()]
}
