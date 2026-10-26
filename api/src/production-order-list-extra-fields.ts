import { productionListAttachmentFields, productionListBooleanFields, productionListNumberFields, productionListRestrictedFields, productionListTextFields } from '../../shared/production-list-fields.js'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options.js'
import type { ColumnFilterExpression } from './list-column-filters.js'
import { productionAttachmentImages, productionPayloadObject } from './production-order-fields.js'

const textSql = (field: string) => `NULLIF(BTRIM(po.payload->>'${field}'), '')`
const booleanSql = (field: string) => {
  const value = field === 'needsCadConfirmation'
    ? `CASE WHEN po.payload->>'workflowEntry' = 'labor' THEN 'false' ELSE po.payload->>'${field}' END`
    : `po.payload->>'${field}'`
  return `CASE WHEN ${value} = 'true' THEN '是' WHEN ${value} = 'false' THEN '否' ELSE '' END`
}

export const productionExtraColumnExpressions: Record<string, ColumnFilterExpression> = Object.fromEntries([
  ...productionListTextFields.map((field) => [field, { expression: textSql(field), type: 'text' } satisfies ColumnFilterExpression]),
  ...productionListNumberFields.map((field) => {
    const value = textSql(field)
    return [field, { expression: `CASE WHEN ${value} ~ '^[+]?[0-9]+(\\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN ${value}::numeric END`, type: 'number' } satisfies ColumnFilterExpression]
  }),
  ...productionListBooleanFields.map((field) => [field, { expression: booleanSql(field), type: 'select', options: ['是', '否'] } satisfies ColumnFilterExpression]),
  ...productionListAttachmentFields.map((field) => [field, {
    expression: `CASE WHEN jsonb_typeof(po.payload->'${field}') = 'array' THEN CASE WHEN jsonb_array_length(po.payload->'${field}') > 0 THEN '1' ELSE '' END ELSE '' END`, type: 'image',
  } satisfies ColumnFilterExpression]),
])
productionExtraColumnExpressions.style = { expression: textSql('style'), type: 'select', options: STYLE_OPTIONS }
productionExtraColumnExpressions.material = { expression: textSql('material'), type: 'select', options: MATERIAL_OPTIONS }
productionExtraColumnExpressions.urgency = { expression: textSql('urgency'), type: 'select', options: ['紧急', '正常交期'] }

export function productionListExtraPayloadSql(canSeeSupplier: boolean) {
  const fields = [...productionListTextFields, ...productionListNumberFields, ...productionListBooleanFields, ...productionListAttachmentFields]
    .filter((field) => canSeeSupplier || !productionListRestrictedFields.has(field))
  return `jsonb_build_object(${fields.map((field) => `'${field}', ${field === 'needsCadConfirmation' ? "CASE WHEN po.payload->>'workflowEntry' = 'labor' THEN 'false'::jsonb ELSE po.payload->'needsCadConfirmation' END" : `po.payload->'${field}'`}`).join(', ')})`
}

export function productionListExtraValues(orderId: string, value: unknown, canSeeSupplier: boolean) {
  const payload = productionPayloadObject(value)
  const result: Record<string, unknown> = {}
  for (const field of [...productionListTextFields, ...productionListNumberFields]) {
    if (!canSeeSupplier && productionListRestrictedFields.has(field)) continue
    const raw = payload[field]
    result[field] = typeof raw === 'string' ? raw.trim() || null : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : null
  }
  for (const field of productionListBooleanFields) {
    const raw = payload[field]
    result[field] = raw === true || raw === 'true' ? true : raw === false || raw === 'false' ? false : null
  }
  for (const field of productionListAttachmentFields) result[field] = productionAttachmentImages(orderId, payload, field, field, field)
  return result
}
