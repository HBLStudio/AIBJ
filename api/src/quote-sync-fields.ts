import { readQuoteCastingWeight, setQuoteCastingWeight } from '../../shared/quote-casting-weight.js'

export function quoteSyncCastingWeight(fields: Record<string, unknown>) {
  const weight = readQuoteCastingWeight(fields)
  return weight === null ? null : String(weight)
}

export function quoteSyncFields(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const weight = quoteSyncCastingWeight(source)
  if (Object.hasOwn(source, '倒模重量') && (source.倒模重量 == null || String(source.倒模重量).trim() === '')) return { ...target, 倒模重量: '' }
  if (weight === null) return { ...target }
  const fields = { ...target }
  setQuoteCastingWeight(fields, weight)
  return fields
}
