import { mapLegacyLabor } from '../shared/legacy-labor-import.js'

export type PriceHistory = { action: string; before_value?: unknown; after_value?: unknown }
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
function amount(value: unknown): number | null {
  if (value == null || String(value).trim() === '') return null
  const result = Number(value)
  if (!Number.isFinite(result) || result < 0) throw new Error('invalid_price_history')
  return result
}

export function hasLaterFinalPriceChange(history: PriceHistory[]) {
  return history.some(item => {
    const before = object(object(item.before_value).confirmation)
    const after = object(object(item.after_value).confirmation)
    return Object.hasOwn(after, '最终价格') && amount(before.最终价格) !== amount(after.最终价格)
  })
}

export function planLegacyFinalPrice(input: {
  legacyId: string
  currentPrice: string | number | null
  source?: { record_id: string; fields?: Record<string, unknown> }
  history: PriceHistory[]
}) {
  if (!input.source || input.source.record_id !== input.legacyId || !input.source.fields) throw new Error('legacy_source_missing_or_mismatched')
  const target = mapLegacyLabor({ recordId: input.legacyId, fields: input.source.fields }).finalPrice
  if (target !== null && (!Number.isFinite(target) || target < 0)) throw new Error('legacy_final_price_invalid')
  const current = amount(input.currentPrice)
  if (current === target) return { kind: 'unchanged' as const, current, target }
  if (hasLaterFinalPriceChange(input.history)) return { kind: 'preserve_manual' as const, current, target }
  return { kind: 'repair' as const, current, target }
}
