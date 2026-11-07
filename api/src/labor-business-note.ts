import { payloadFieldText, payloadFields } from './new-quote-fields.js'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** Production is authoritative when its remark exists, including a deliberately empty value. */
export function laborBusinessNote(
  row: { fields: unknown; production_order_payload?: unknown; production_business_note_payload?: unknown },
  relatedFields: Record<string, unknown> = {},
): string | null {
  const production = record(row.production_business_note_payload ?? row.production_order_payload)
  if (Object.hasOwn(production, 'remark')) return payloadFieldText(production.remark) ?? ''
  const productionFields = record(production.fields)
  if (Object.hasOwn(productionFields, '备注')) return payloadFieldText(productionFields.备注) ?? ''
  const fields = payloadFields(row.fields)
  if (Object.hasOwn(fields, '业务备注')) return payloadFieldText(fields.业务备注) ?? ''
  return payloadFieldText(relatedFields.业务备注)
}
