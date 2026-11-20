import { payloadFieldText } from './new-quote-fields.js'

export const LABOR_ORDER_QUANTITY_FIELDS = ['下单数量', '报价数量', '数量'] as const

// An explicitly cleared current field must not restore an older quantity.
export function laborOrderQuantity(fields: Record<string, unknown>) {
  for (const key of LABOR_ORDER_QUANTITY_FIELDS) {
    if (Object.hasOwn(fields, key)) return payloadFieldText(fields[key])
  }
  return null
}

export function laborOrderQuantityNumber(fields: Record<string, unknown>): number | '' {
  const raw = laborOrderQuantity(fields)
  if (!raw) return ''
  const normalized = raw.replace(/,/g, '').replace(/[^\d.-]/g, '')
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return ''
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : ''
}

export function laborOrderQuantityNumericSql(payloadExpr: string) {
  const raw = `(CASE ${LABOR_ORDER_QUANTITY_FIELDS.map(key =>
    `WHEN ${payloadExpr}->'fields' ? '${key}' THEN ${payloadExpr}->'fields'->'${key}'`,
  ).join(' ')} ELSE NULL END)`
  const text = `CASE WHEN jsonb_typeof(${raw}) = 'array' THEN (
    SELECT string_agg(COALESCE(segment->>'text', segment->>'name',
      CASE WHEN jsonb_typeof(segment) IN ('string', 'number') THEN segment #>> '{}' END), '' ORDER BY ordinal)
    FROM jsonb_array_elements(${raw}) WITH ORDINALITY AS segments(segment, ordinal)
    WHERE ordinal <= 100
  ) WHEN jsonb_typeof(${raw}) = 'object' THEN COALESCE(${raw}->>'text', ${raw}->>'name')
    WHEN jsonb_typeof(${raw}) IN ('string', 'number') THEN ${raw} #>> '{}' ELSE NULL END`
  const digits = `regexp_replace(COALESCE(${text}, ''), '[^0-9.-]', '', 'g')`
  return `CASE WHEN (${digits}) ~ '^-?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
    THEN (${digits})::numeric ELSE NULL END`
}
