import type { LaborBatchResultItem } from './laborBatchResults'

export type LaborBatchDeltaOperation = 'add' | 'sub'

export type LaborBatchFinalResultsValues = {
  supplier?: string
  finalPrice?: string
  finalPlateFee?: string
  finalPriceOperation?: LaborBatchDeltaOperation
  finalPlateFeeOperation?: LaborBatchDeltaOperation
}

export type LaborBatchFinalResultsBody = {
  recordIds: string[]
  supplier?: string
  finalPrice?: number
  finalPlateFee?: number
  operation?: LaborBatchDeltaOperation
}

export function toggleLaborBatchDelta(
  current: LaborBatchDeltaOperation | null,
  next: LaborBatchDeltaOperation,
): LaborBatchDeltaOperation | null {
  return current === next ? null : next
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
  if (!recordIds.length) return []
  const supplier = values.supplier?.trim() || null
  const price = parsedField(values.finalPrice, values.finalPriceOperation)
  const plate = parsedField(values.finalPlateFee, values.finalPlateFeeOperation)
  if (!price && !plate) return supplier ? [{ recordIds, supplier }] : []
  const sameOperation = (price?.operation ?? undefined) === (plate?.operation ?? undefined)
  let bodies: LaborBatchFinalResultsBody[]
  if (price && plate && sameOperation) {
    bodies = [{
      recordIds,
      finalPrice: price.amount,
      finalPlateFee: plate.amount,
      ...(price.operation ? { operation: price.operation } : {}),
    }]
  } else {
    bodies = []
    if (price) {
      bodies.push({
        recordIds,
        finalPrice: price.amount,
        ...(price.operation ? { operation: price.operation } : {}),
      })
    }
    if (plate) {
      bodies.push({
        recordIds,
        finalPlateFee: plate.amount,
        ...(plate.operation ? { operation: plate.operation } : {}),
      })
    }
  }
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
