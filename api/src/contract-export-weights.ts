import { isContractSilverMaterial } from './contract-export-dates.js'
import { payloadNumber } from './labor-workspace-map.js'

export type ContractExportWeightFields = {
  silverPrice: number | ''
  stoneWeight: number | ''
  singleSilverWeight: number | ''
  totalSilverWeight: number | ''
}

function roundWeight(value: number) {
  return Math.round(value * 100) / 100
}

function firstWeight(...values: unknown[]) {
  for (const value of values) {
    const parsed = typeof value === 'number' && Number.isFinite(value) ? value : payloadNumber(value)
    if (parsed != null) return parsed
  }
  return null
}

function emptyOr(value: number | null): number | '' {
  return value == null ? '' : value
}

function stoneWeightFromRows(rows: unknown) {
  if (!Array.isArray(rows)) return null
  let total = 0
  let found = false
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const record = row as { groupKey?: string; fieldValues?: Record<string, unknown>; quantity?: unknown }
    if (record.groupKey !== '石头明细') continue
    const values = record.fieldValues && typeof record.fieldValues === 'object' ? record.fieldValues : {}
    const weight = firstWeight(values.stoneWeight, values['石头重量'], values['石头重量(ct)'], values.重量)
    if (weight == null) continue
    const quantity = firstWeight(values.quantity, values.数量, record.quantity) ?? 1
    total += weight * quantity
    found = true
  }
  return found ? roundWeight(total) : null
}

export function contractExportWeightFields(input: {
  material: string
  quantity: number | ''
  castingWeight?: string | number | null
  semiFinishedWeight?: string | number | null
  calculationSemiFinishedWeight?: unknown
  detailRows?: unknown
}): ContractExportWeightFields {
  const stoneWeight = emptyOr(stoneWeightFromRows(input.detailRows))
  if (!isContractSilverMaterial(input.material)) {
    return { silverPrice: '', stoneWeight, singleSilverWeight: '', totalSilverWeight: '' }
  }
  const drawingWeight = firstWeight(input.castingWeight)
  const semiFinishedWeight = firstWeight(input.semiFinishedWeight, input.calculationSemiFinishedWeight)
  if (drawingWeight == null && semiFinishedWeight == null) {
    return { silverPrice: '', stoneWeight, singleSilverWeight: '', totalSilverWeight: '' }
  }
  const singleSilverWeight = roundWeight((drawingWeight ?? 0) + (semiFinishedWeight ?? 0))
  return {
    silverPrice: '',
    stoneWeight,
    singleSilverWeight,
    totalSilverWeight: typeof input.quantity === 'number' ? roundWeight(singleSilverWeight * input.quantity) : '',
  }
}
