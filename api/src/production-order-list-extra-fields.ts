import { productionListAttachmentFields, productionListBooleanFields, productionListNumberFields, productionListFieldVisible, productionListTextFields } from '../../shared/production-list-fields.js'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options.js'
import type { ColumnFilterExpression } from './list-column-filters.js'
import { productionAttachmentImages, productionPayloadObject } from './production-order-fields.js'
import { productionFinalCadReadPayload, productionFinalFromCadSql } from './production-final-cad.js'

const workflowAttachmentLabels: Record<string, string> = { sampleImages: '样品实物图', moldImages: '模具影像' }
function workflowAttachmentSql(field: string) {
  const local = "po.payload->'" + field + "'"
  return "CASE WHEN jsonb_typeof(" + local + ") = 'array' AND " + local + " <> '[]'::jsonb THEN " + local + " ELSE po.payload #> '{fields," + workflowAttachmentLabels[field] + "}' END"
}

const textSql = (field: string) => `NULLIF(BTRIM(po.payload->>'${field}'), '')`
const laborFlowSql = `CASE WHEN po.payload->>'skipLaborConfirmation' = 'true' THEN '否' WHEN po.payload->>'skipLaborConfirmation' = 'false' THEN '是' WHEN po.payload->>'laborFlow' IN ('直接合同下单', '否') THEN '否' ELSE '是' END`
const cadSourceSql = `CASE WHEN po.payload ? 'cadImages' THEN po.payload->'cadImages' ELSE po.payload #> '{fields,CAD图}' END`
const finalSavedSourceSql = `CASE WHEN jsonb_typeof(po.payload->'finalConfirmationImages') = 'array' THEN po.payload->'finalConfirmationImages'
  WHEN jsonb_typeof(po.payload #> '{fields,finalConfirmationImages}') = 'array' THEN po.payload #> '{fields,finalConfirmationImages}'
  ELSE po.payload #> '{fields,最终确认图片}' END`
const finalSourceSql = `CASE WHEN ${productionFinalFromCadSql()} THEN (${cadSourceSql}) ELSE (${finalSavedSourceSql}) END`

// Quote-created production orders keep the product fields on the related quote
// rather than copying them into the production payload. Prefer an explicit
// production value, then fall back to the immutable quote snapshot fields.
export const productionListStyleSql = `COALESCE(${textSql('style')}, NULLIF(BTRIM(q.payload #>> '{fields,款式}'), ''), '')`
export const productionListMaterialSql = `COALESCE(${textSql('material')}, NULLIF(BTRIM(q.payload #>> '{fields,材质}'), ''), '')`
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
for (const field of Object.keys(workflowAttachmentLabels)) {
  const value = '(' + workflowAttachmentSql(field) + ')'
  productionExtraColumnExpressions[field] = { expression: "CASE WHEN jsonb_typeof(" + value + ") = 'array' THEN CASE WHEN jsonb_array_length(" + value + ") > 0 THEN '1' ELSE '' END ELSE '' END", type: 'image' }
}
productionExtraColumnExpressions.style = { expression: productionListStyleSql, type: 'select', options: STYLE_OPTIONS }
productionExtraColumnExpressions.material = { expression: productionListMaterialSql, type: 'select', options: MATERIAL_OPTIONS }
productionExtraColumnExpressions.urgency = { expression: textSql('urgency'), type: 'select', options: ['紧急', '正常交期'] }
productionExtraColumnExpressions.laborFlow = { expression: laborFlowSql, type: 'select', options: ['是', '否'] }
productionExtraColumnExpressions.finalConfirmationImages = { expression: `CASE WHEN jsonb_typeof((${finalSourceSql})) = 'array' THEN CASE WHEN jsonb_array_length((${finalSourceSql})) > 0 THEN '1' ELSE '' END ELSE '' END`, type: 'image' }

export function productionListExtraPayloadSql(canSeeSupplier: boolean, canSeeConfirmedLaborFee = canSeeSupplier) {
  const fields = [...productionListTextFields, ...productionListNumberFields, ...productionListBooleanFields, ...productionListAttachmentFields]
    .filter((field) => productionListFieldVisible(field, canSeeSupplier, canSeeConfirmedLaborFee))
  return `jsonb_build_object('designSourceSync', po.payload->'designSourceSync', 'workflowChoicesDeferred', po.payload->'workflowChoicesDeferred', 'contractReturnPending', po.payload->'contractReturnPending', 'finalConfirmationFromCad', (${productionFinalFromCadSql()}), ${fields.map((field) => {
    if (field === 'cadImages') return `'cadImages', CASE WHEN ${productionFinalFromCadSql()} THEN (${cadSourceSql}) ELSE po.payload->'cadImages' END`
    if (field === 'finalConfirmationImages') return `'finalConfirmationImages', (${finalSourceSql})`
    if (Object.hasOwn(workflowAttachmentLabels, field)) return "'" + field + "', " + workflowAttachmentSql(field)
    if (field === 'laborFlow') return `'laborFlow', to_jsonb(${laborFlowSql})`
    if (field === 'style') return `'style', to_jsonb(${productionListStyleSql})`
    if (field === 'material') return `'material', to_jsonb(${productionListMaterialSql})`
    return `'${field}', ${field === 'needsCadConfirmation' ? "CASE WHEN po.payload->>'workflowEntry' = 'labor' THEN 'false'::jsonb ELSE po.payload->'needsCadConfirmation' END" : `po.payload->'${field}'`}`
  }).join(', ')})`
}

export function productionListExtraValues(orderId: string, value: unknown, canSeeSupplier: boolean, canSeeConfirmedLaborFee = canSeeSupplier) {
  const raw = productionPayloadObject(value)
  const payload = productionFinalCadReadPayload(raw, raw.finalConfirmationFromCad === true)
  const result: Record<string, unknown> = {}
  for (const field of [...productionListTextFields, ...productionListNumberFields]) {
    if (!productionListFieldVisible(field, canSeeSupplier, canSeeConfirmedLaborFee)) continue
    const raw = payload[field]
    result[field] = typeof raw === 'string' ? raw.trim() || null : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : null
  }
  for (const field of productionListBooleanFields) {
    const raw = payload[field]
    result[field] = raw === true || raw === 'true' ? true : raw === false || raw === 'false' ? false : null
  }
  const skipLabor = payload.skipLaborConfirmation
  result.laborFlow = skipLabor === true || skipLabor === 'true' ? '否'
    : skipLabor === false || skipLabor === 'false' ? '是'
    : payload.laborFlow === '直接合同下单' || payload.laborFlow === '否' ? '否'
    : '是'
  for (const field of productionListAttachmentFields) {
    const label = workflowAttachmentLabels[field] ?? field
    result[field] = productionAttachmentImages(orderId, payload, field, label, field === 'moldImages' ? '版种影像' : field === 'sampleImages' ? '产品影像' : label)
  }
  return result
}
