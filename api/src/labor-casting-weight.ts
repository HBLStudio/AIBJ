import { quoteCastingWeightValue } from '../../shared/quote-casting-weight.js'

export function laborCastingWeightValue(
  laborFields: Record<string, unknown>,
  relatedFields: Record<string, unknown> = {},
  calculationFields: Record<string, unknown> = {},
): unknown {
  if (Object.hasOwn(laborFields, '倒模重量')) return laborFields.倒模重量
  const relatedWeight = quoteCastingWeightValue(relatedFields)
  return relatedWeight !== undefined ? relatedWeight : calculationFields.倒模重量
}
