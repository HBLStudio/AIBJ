import { businessRecordIdExactSql, businessRecordIdPrefixSql, businessRecordIdSql } from './business-record-ids.js'
import { escapeLikePattern, looksLikeFeishuRecordIdTerm, looksLikeUuidTerm, normalizeWorkspaceSearchScope } from '../../shared/workspace-search.js'
import { WORKSPACE_MAX_PAGE_SIZE } from '../../shared/workspace-pagination.js'
import {
  fieldTypesFromExpressions,
  parseColumnFilters,
  parsePositiveInt,
  parseSearchTerms,
  type ColumnFilterType,
  type ParsedColumnFilter,
} from './list-column-filters.js'
import { contractProductionOrderJoin, effectiveLaborTypeSql, laborStatuses } from './labor-workspace-access.js'
import { relatedContractStatusOptions, relatedContractStatusSql } from './related-order-status.js'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options.js'
import { storedMaterialSql } from './stored-material-sql.js'
import { CONTRACT_WORKSPACE_ENTERED_AT_FIELD } from './labor-fields.js'
import { laborSupplierNotesSql } from './labor-list-supplier-notes.js'
import { contractListDisplayStatusSql, contractListStatusOptions, contractVoidedAtSql, laborListStatusSql, laborVoidedSql } from './contract-void-status.js'
import { normalizeContractStatusFilterValue } from '../../shared/contract-export-access.js'
import { laborOrderQuantityNumericSql } from './labor-order-quantity.js'
import { bitableLaborSourceSql } from './labor-increase-source.js'

const laborTypeOptions = ['原始工费', '更新工费', '涨价工费'] as const
const syncStatusOptions = ['synced', 'pending', 'failed'] as const

export type WorkspaceListQuery = {
  scope?: string
  page?: string
  pageSize?: string
  afterCreatedAt?: string
  afterId?: string
  query?: string
  searchScope?: string
  status?: string
  category?: string
  sortField?: string
  sortDirection?: string
  sortRules?: string
  columnFilters?: string
  columnFilterLogic?: string
  idsOnly?: string
  idsPageSize?: string
}

export const laborCategories = ['bulk', 'sample', 'legacy', 'bitable', 'closed', 'voided'] as const
export type LaborCategory = typeof laborCategories[number]

export const laborOrderTypeSql = `COALESCE(
  CASE
    WHEN pq.payload->'fields'->'订单类型' @> '"大货"'::jsonb OR pq.payload->'fields'->'订单类型' @> '["大货"]'::jsonb THEN '大货'
    WHEN pq.payload->'fields'->'订单类型' @> '"样品"'::jsonb OR pq.payload->'fields'->'订单类型' @> '["样品"]'::jsonb THEN '样品'
    WHEN pq.payload->'fields'->'订单类型' @> '"opt8j6VRYm"'::jsonb OR pq.payload->'fields'->'订单类型' @> '["opt8j6VRYm"]'::jsonb THEN '大货'
    WHEN pq.payload->'fields'->'订单类型' @> '"opt6hDLCw1"'::jsonb OR pq.payload->'fields'->'订单类型' @> '["opt6hDLCw1"]'::jsonb THEN '样品'
    WHEN production_order.production_order_payload->'orderType' @> '"大货"'::jsonb OR production_order.production_order_payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
    WHEN production_order.production_order_payload->'orderType' @> '"样品"'::jsonb OR production_order.production_order_payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
  END,
  NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '订单类型')}), ''),
  NULLIF(BTRIM(production_order.production_order_payload->>'orderType'), ''),
  ''
)`

export const laborCategorySql: Record<LaborCategory, string> = {
  bulk: `(NULLIF(BTRIM(l.legacy_labor_id), '') IS NULL AND (${laborOrderTypeSql}) = '大货')`,
  sample: `(NULLIF(BTRIM(l.legacy_labor_id), '') IS NULL AND (${laborOrderTypeSql}) = '样品')`,
  legacy: `NULLIF(BTRIM(l.legacy_labor_id), '') IS NOT NULL`,
  bitable: bitableLaborSourceSql,
  closed: `COALESCE(production_order.production_order_workflow_status, '') = '已结单'`,
  voided: laborVoidedSql,
}

export function payloadFieldTextSql(payloadExpr: string, fieldName: string) {
  return `aibj_workspace_field_text(${payloadExpr} #> '{fields,${fieldName}}')`
}

export function payloadNumericSql(payloadExpr: string, fieldName: string) {
  return `NULLIF(regexp_replace(COALESCE(${payloadFieldTextSql(payloadExpr, fieldName)}, ''), '[^0-9.-]', '', 'g'), '')::numeric`
}

export function payloadImagePresenceSql(payloadExpr: string, fieldName: string) {
  return `CASE WHEN jsonb_typeof(${payloadExpr}->'fields'->'${fieldName}') = 'array' AND jsonb_array_length(COALESCE(${payloadExpr}->'fields'->'${fieldName}', '[]'::jsonb)) > 0 THEN '1' ELSE '' END`
}

export function payloadTimestampSql(payloadExpr: string, fieldName: string) {
  const textSql = payloadFieldTextSql(payloadExpr, fieldName)
  const raw = `${payloadExpr}->'fields'->'${fieldName}'`
  return `CASE
    WHEN jsonb_typeof(${raw}) = 'number' THEN to_timestamp((${raw})::float8 / CASE WHEN (${raw})::float8 > 1e12 THEN 1000 ELSE 1 END)
    WHEN (${textSql}) ~ '^[0-9]{13}$' THEN to_timestamp((${textSql})::float8 / 1000)
    WHEN (${textSql}) ~ '^[0-9]{10}$' THEN to_timestamp((${textSql})::float8)
    WHEN (${textSql}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}' THEN (${textSql})::timestamptz
    WHEN (${textSql}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN to_timestamp(substring(${textSql} from 1 for 10), 'YYYY-MM-DD')
    ELSE NULL
  END`
}

const skuText = `COALESCE(${payloadFieldTextSql('pq.payload', 'SKU')}, '')`
const supplierText = `COALESCE(${payloadFieldTextSql('pq.payload', '修改供应商')}, NULLIF(pq.supplier_name, ''), '')`
const salespersonText = `COALESCE(NULLIF(BTRIM(related_quote.payload #>> '{fields,业务员,0,name}'), ''), NULLIF(BTRIM(related_quote.payload #>> '{fields,业务员,name}'), ''), NULLIF(BTRIM(pq.payload #>> '{fields,业务员,0,name}'), ''), NULLIF(BTRIM(pq.payload #>> '{fields,业务员,name}'), ''), '')`
export const laborListRequirementsSql = `CASE WHEN pq.labor_status = '审核通过'
  THEN COALESCE(NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '生产要求')}), ''), '')
  ELSE COALESCE(
    NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '生产要求')}), ''),
    NULLIF(BTRIM(${payloadFieldTextSql('related_quote.payload', '生产要求')}), ''),
    NULLIF(BTRIM(${payloadFieldTextSql('related_quote.payload', '产品描述')}), ''),
    NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '产品描述')}), ''),
    ''
  ) END`
const requirementsText = laborListRequirementsSql
const relatedQuoteText = `COALESCE(${payloadFieldTextSql('pq.payload', '关联报价ID')}, '')`
const relatedQuoteIdSql = `NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '关联报价ID')}), '')`
export const laborRelatedQuoteJoins = `LEFT JOIN LATERAL (
             SELECT q.payload, calc.inputs AS calculation_inputs
               FROM quotes q
               LEFT JOIN LATERAL (
                 SELECT c.inputs
                   FROM quote_calculations c
                  WHERE c.quote_id = q.id
                  ORDER BY c.version DESC, c.created_at DESC, c.id DESC
                  LIMIT 1
               ) calc ON true
              WHERE q.deleted_at IS NULL
                AND q.feishu_record_id = ${relatedQuoteIdSql}
              ORDER BY q.updated_at DESC, q.id DESC
              LIMIT 1
           ) related_quote ON true`
const rawLaborListMaterialSql = `COALESCE(
    NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '材质')}), ''),
    NULLIF(BTRIM(${payloadFieldTextSql('related_quote.payload', '材质')}), ''),
    NULLIF(BTRIM(${payloadFieldTextSql("(related_quote.calculation_inputs->'inputs')", '材质')}), ''),
    ''
  )`
export const laborListMaterialSql = storedMaterialSql(rawLaborListMaterialSql)
export const laborListStyleSql = `COALESCE(
    NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '款式')}), ''),
    NULLIF(BTRIM(${payloadFieldTextSql('related_quote.payload', '款式')}), ''),
    NULLIF(BTRIM(${payloadFieldTextSql("(related_quote.calculation_inputs->'inputs')", '款式')}), ''),
    ''
  )`
const materialText = laborListMaterialSql
const styleText = laborListStyleSql
const materialStyleText = `CONCAT_WS('·', NULLIF(BTRIM(${materialText}), ''), NULLIF(BTRIM(${styleText}), ''))`
const laborImagePresence = payloadImagePresenceSql('pq.payload', '产品图')
const laborQuantityNumeric = laborOrderQuantityNumericSql('pq.payload')
export const laborConfirmedAmountSql = `CASE WHEN pq.payload->'fields' ? '最终价格' THEN l.final_price ELSE COALESCE(l.final_price, ${payloadNumericSql('pq.payload', '工费')}) END`
export const laborPlateFeeSql = payloadNumericSql('pq.payload', '业务报给客户的版费')
export const laborFinalPlateFeeSql = `CASE WHEN NULLIF(BTRIM(l.legacy_labor_id), '') IS NOT NULL OR pq.payload->'fields' ? '最终版费' THEN l.final_plate_fee ELSE COALESCE(l.final_plate_fee, ${payloadNumericSql('pq.payload', '给供应商的版费')}) END`
export const laborSampleFeeSql = `l.sample_fee`
export const laborQuoteInfoPurchaseCostSql = `NULLIF(substring(COALESCE(${payloadFieldTextSql('pq.payload', '报价信息')}, '') from '采购成本[:：][[:space:]]*([0-9]+(?:\\.[0-9]+)?)'), '')::numeric`
export const laborPurchaseCostSql = `COALESCE(
  (
    SELECT COALESCE(q.final_amount, ${payloadNumericSql('q.payload', '采购成本')})
      FROM quotes q
     WHERE q.deleted_at IS NULL
       AND q.feishu_record_id = NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '关联报价ID')}), '')
     LIMIT 1
  ),
  ${laborQuoteInfoPurchaseCostSql}
)`

export function laborFromSqlFor(predicate: string) {
  const parts = ['labor_fee_confirmations l', 'JOIN production_quotes pq ON pq.id = l.production_quote_id']
  if (/\bquoter\./.test(predicate)) parts.push('LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id')
  if (/\bpurchaser\./.test(predicate)) parts.push('LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id')
  if (/\bproduction_order\./.test(predicate)) parts.push(contractProductionOrderJoin)
  if (/\brelated_quote\./.test(predicate)) parts.push(laborRelatedQuoteJoins)
  return parts.join('\n           ')
}

export function contractFromSqlFor(predicate: string) {
  const parts = ['supplier_contracts c', 'JOIN production_quotes pq ON pq.id = c.production_quote_id']
  if (/\bl\./.test(predicate)) parts.push('LEFT JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL')
  if (/\bquoter\./.test(predicate)) parts.push('LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id')
  if (/\bpurchaser\./.test(predicate)) parts.push('LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id')
  if (/\bproduction_order\./.test(predicate)) parts.push(contractProductionOrderJoin)
  if (/\brelated_quote\./.test(predicate)) parts.push(laborRelatedQuoteJoins)
  return parts.join('\n           ')
}

export const laborFromSql = `labor_fee_confirmations l
           JOIN production_quotes pq ON pq.id = l.production_quote_id
           LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
           LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id
           ${contractProductionOrderJoin}
           ${laborRelatedQuoteJoins}`
export const laborListJoinsSql = laborFromSql.slice('labor_fee_confirmations l'.length)

export const contractFromSql = `supplier_contracts c
           JOIN production_quotes pq ON pq.id = c.production_quote_id
           LEFT JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
           LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
           LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id
           ${contractProductionOrderJoin}
           ${laborRelatedQuoteJoins}`
export const contractListJoinsSql = contractFromSql.slice('supplier_contracts c'.length)

export const laborColumnFilterExpressions = {
  image: { expression: laborImagePresence, type: 'image' },
  material: { expression: materialText, type: 'select', options: MATERIAL_OPTIONS },
  style: { expression: styleText, type: 'select', options: STYLE_OPTIONS },
  materialStyle: { expression: materialText, secondaryExpression: styleText, type: 'dualSelect' },
  sku: { expression: skuText, type: 'text' },
  productionRequirements: { expression: requirementsText, type: 'text' },
  relatedQuoteId: { expression: relatedQuoteText, type: 'text' },
  legacyLaborId: { expression: `COALESCE(l.legacy_labor_id, '')`, type: 'text' },
  supplier: { expression: supplierText, type: 'text' },
  supplierNotes: { expression: laborSupplierNotesSql(relatedQuoteIdSql), type: 'text' },
  salesperson: { expression: salespersonText, type: 'select', optionRoles: ['sales', 'super_admin'] },
  quantity: { expression: laborQuantityNumeric, type: 'number' },
  orderType: { expression: laborOrderTypeSql, type: 'select', options: ['大货', '样品'] },
  laborType: { expression: `COALESCE(pq.labor_type, '')`, type: 'select', options: laborTypeOptions },
  laborStatus: { expression: `COALESCE(${laborListStatusSql}, '')`, type: 'select', options: [...laborStatuses] },
  orderStatus: { expression: relatedContractStatusSql, type: 'select', options: relatedContractStatusOptions },
  quoter: { expression: `COALESCE(quoter.name, '')`, type: 'select', optionRoles: ['quoter', 'design_dev', 'super_admin'] },
  finalAmount: { expression: laborConfirmedAmountSql, type: 'number' },
  purchaseCost: { expression: laborPurchaseCostSql, type: 'number' },
  plateFee: { expression: laborPlateFeeSql, type: 'number' },
  finalPlateFee: { expression: laborFinalPlateFeeSql, type: 'number' },
  sampleFee: { expression: laborSampleFeeSql, type: 'number' },
  createdAt: { expression: `(l.created_at AT TIME ZONE 'Asia/Shanghai')`, type: 'date' },
  updatedAt: { expression: `(l.updated_at AT TIME ZONE 'Asia/Shanghai')`, type: 'date' },
  recordId: { expression: `${businessRecordIdSql('labor', 'l.id')}`, type: 'text' },
  syncStatus: { expression: `COALESCE(l.sync_status, pq.sync_status, '')`, type: 'select', options: syncStatusOptions },
} as const

export const laborSortExpressions: Record<keyof typeof laborColumnFilterExpressions, string> = {
  image: `CASE WHEN jsonb_typeof(pq.payload->'fields'->'产品图') = 'array' AND jsonb_array_length(COALESCE(pq.payload->'fields'->'产品图', '[]'::jsonb)) > 0 THEN 1 ELSE 0 END`,
  material: materialText,
  style: styleText,
  materialStyle: materialStyleText,
  sku: skuText,
  productionRequirements: requirementsText,
  relatedQuoteId: relatedQuoteText,
  legacyLaborId: `COALESCE(l.legacy_labor_id, '')`,
  supplier: supplierText,
  supplierNotes: laborColumnFilterExpressions.supplierNotes.expression,
  salesperson: salespersonText,
  quantity: laborQuantityNumeric,
  orderType: laborOrderTypeSql,
  laborType: `COALESCE(pq.labor_type, '')`,
  laborStatus: `COALESCE(${laborListStatusSql}, '')`,
  orderStatus: relatedContractStatusSql,
  quoter: `COALESCE(quoter.name, '')`,
  finalAmount: laborConfirmedAmountSql,
  purchaseCost: laborPurchaseCostSql,
  plateFee: laborPlateFeeSql,
  finalPlateFee: laborFinalPlateFeeSql,
  sampleFee: laborSampleFeeSql,
  createdAt: 'l.created_at',
  updatedAt: 'l.updated_at',
  recordId: `${businessRecordIdSql('labor', 'l.id')}`,
  syncStatus: `COALESCE(l.sync_status, pq.sync_status, '')`,
}

// Keep the public column key for saved layouts; its value is the latest contract entry.
export const ownerConfirmedAtSql = `COALESCE(GREATEST(
  ${payloadTimestampSql('pq.payload', CONTRACT_WORKSPACE_ENTERED_AT_FIELD)},
  ${payloadTimestampSql('pq.payload', '老板已确认的时间')},
  (SELECT MAX(entry_audit.created_at) FROM audit_logs entry_audit
    WHERE entry_audit.entity_type = 'labor_fee_confirmation'
      AND entry_audit.entity_id = l.id AND entry_audit.action = 'labor.approve'),
  (SELECT MAX(entry_audit.created_at) FROM audit_logs entry_audit
    WHERE entry_audit.entity_type = 'production_order'
      AND entry_audit.entity_id = production_order.production_order_id
      AND ((entry_audit.action = 'production_order.confirm_supplier'
            AND entry_audit.after_value->>'skipLaborConfirmation' = 'true')
        OR (entry_audit.action = 'production_order.return_to_step'
            AND entry_audit.after_value->>'workflow_status' = '待合同下单')))
), c.created_at)`
const exportedAtSql = payloadTimestampSql('pq.payload', '合同导出时间')

export const contractColumnFilterExpressions = {
  image: { expression: laborImagePresence, type: 'image' },
  material: { expression: materialText, type: 'select', options: MATERIAL_OPTIONS },
  style: { expression: styleText, type: 'select', options: STYLE_OPTIONS },
  materialStyle: { expression: materialText, secondaryExpression: styleText, type: 'dualSelect' },
  sku: { expression: skuText, type: 'text' },
  productionRequirements: { expression: requirementsText, type: 'text' },
  supplier: { expression: supplierText, type: 'text' },
  quoter: { expression: `COALESCE(quoter.name, '')`, type: 'select', optionRoles: ['quoter', 'design_dev', 'super_admin'] },
  purchaser: { expression: `COALESCE(purchaser.name, '')`, type: 'select', optionRoles: ['purchaser', 'super_admin'] },
  laborType: { expression: effectiveLaborTypeSql, type: 'select', options: laborTypeOptions },
  quantity: { expression: laborQuantityNumeric, type: 'number' },
  finalPrice: { expression: laborConfirmedAmountSql, type: 'number' },
  finalPlateFee: { expression: laborFinalPlateFeeSql, type: 'number' },
  sampleFee: { expression: laborSampleFeeSql, type: 'number' },
  contractStatus: { expression: contractListDisplayStatusSql, type: 'select', options: contractListStatusOptions },
  ownerConfirmedAt: { expression: `(${ownerConfirmedAtSql} AT TIME ZONE 'Asia/Shanghai')`, type: 'date' },
  exportedAt: { expression: `(${exportedAtSql} AT TIME ZONE 'Asia/Shanghai')`, type: 'date' },
  voidedAt: { expression: `((${contractVoidedAtSql}) AT TIME ZONE 'Asia/Shanghai')`, type: 'date' },
  recordId: { expression: `${businessRecordIdSql('contract', 'c.id')}`, type: 'text' },
  syncStatus: { expression: `COALESCE(c.sync_status, pq.sync_status, '')`, type: 'select', options: syncStatusOptions },
  updatedAt: { expression: `(c.updated_at AT TIME ZONE 'Asia/Shanghai')`, type: 'date' },
} as const

export const contractSortExpressions: Record<keyof typeof contractColumnFilterExpressions, string> = {
  image: `CASE WHEN jsonb_typeof(pq.payload->'fields'->'产品图') = 'array' AND jsonb_array_length(COALESCE(pq.payload->'fields'->'产品图', '[]'::jsonb)) > 0 THEN 1 ELSE 0 END`,
  material: materialText,
  style: styleText,
  materialStyle: materialStyleText,
  sku: skuText,
  productionRequirements: requirementsText,
  supplier: supplierText,
  quoter: `COALESCE(quoter.name, '')`,
  purchaser: `COALESCE(purchaser.name, '')`,
  laborType: effectiveLaborTypeSql,
  quantity: laborQuantityNumeric,
  finalPrice: laborConfirmedAmountSql,
  finalPlateFee: laborFinalPlateFeeSql,
  sampleFee: laborSampleFeeSql,
  contractStatus: contractListDisplayStatusSql,
  ownerConfirmedAt: ownerConfirmedAtSql,
  exportedAt: exportedAtSql,
  voidedAt: contractVoidedAtSql,
  recordId: `${businessRecordIdSql('contract', 'c.id')}`,
  syncStatus: `COALESCE(c.sync_status, pq.sync_status, '')`,
  updatedAt: 'c.updated_at',
}

export type LaborColumnFilterField = keyof typeof laborColumnFilterExpressions
export type ContractColumnFilterField = keyof typeof contractColumnFilterExpressions
export type LaborColumnFilter = ParsedColumnFilter<LaborColumnFilterField>
export type ContractColumnFilter = ParsedColumnFilter<ContractColumnFilterField>

const laborColumnFilterFieldTypes = fieldTypesFromExpressions(laborColumnFilterExpressions) as Record<LaborColumnFilterField, ColumnFilterType>
const contractColumnFilterFieldTypes = fieldTypesFromExpressions(contractColumnFilterExpressions) as Record<ContractColumnFilterField, ColumnFilterType>

const laborSupplierNotesExpr = laborColumnFilterExpressions.supplierNotes.expression
const laborLegacyIdExpr = `COALESCE(l.legacy_labor_id, '')`

export const laborSearchExpression = `LOWER(CONCAT_WS(' ', ${skuText}, ${supplierText}, ${laborLegacyIdExpr}, ${relatedQuoteText}, ${laborSupplierNotesExpr}, quoter.name, ${salespersonText}, ${laborOrderTypeSql}, purchaser.name, ${requirementsText}, ${materialText}, ${styleText}))`
export const contractSearchExpression = `LOWER(CONCAT_WS(' ', ${skuText}, ${supplierText}, quoter.name, purchaser.name, ${requirementsText}, ${materialText}, ${styleText}))`

function relatedQuoteBusinessIdSearchSql(term: string, addValue: (value: string) => string, allowAnyTerm = false) {
  const escaped = escapeLikePattern(term.toUpperCase())
  if (/^bj\d{1,12}$/i.test(term)) {
    return `EXISTS (SELECT 1 FROM quotes rq JOIN business_record_ids bri ON bri.module = 'quotation' AND bri.record_id = rq.id WHERE rq.deleted_at IS NULL AND rq.feishu_record_id = ${relatedQuoteIdSql} AND bri.business_id LIKE ${addValue(`${escaped}%`)} ESCAPE '\\')`
  }
  if (/^\d{2,12}$/.test(term) || (allowAnyTerm && /^[a-z0-9]{1,20}$/i.test(term))) {
    return `EXISTS (SELECT 1 FROM quotes rq JOIN business_record_ids bri ON bri.module = 'quotation' AND bri.record_id = rq.id WHERE rq.deleted_at IS NULL AND rq.feishu_record_id = ${relatedQuoteIdSql} AND bri.business_id LIKE ${addValue(`%${escaped}%`)} ESCAPE '\\')`
  }
  return null
}

function internalRecordIdMatches(
  module: 'labor' | 'contract',
  term: string,
  like: string,
) {
  const clauses: string[] = []
  if (looksLikeUuidTerm(term)) clauses.push(`LOWER(${module === 'labor' ? 'l.id::text' : 'c.id::text'}) LIKE ${like} ESCAPE '\\'`)
  if (looksLikeFeishuRecordIdTerm(term)) {
    clauses.push(`LOWER(COALESCE(pq.feishu_record_id, '')) LIKE ${like} ESCAPE '\\'`)
    clauses.push(`LOWER(COALESCE(pq.production_record_id, '')) LIKE ${like} ESCAPE '\\'`)
  }
  return clauses
}

export function laborSearchCondition(term: string, addValue: (value: string) => string, searchScope = 'all') {
  const scope = normalizeWorkspaceSearchScope('labor', searchScope)
  const escaped = escapeLikePattern(term)
  const like = addValue(`%${escaped}%`)
  if (scope === 'sku') return `(LOWER(${skuText}) LIKE ${like} ESCAPE '\\')`
  if (scope === 'supplier') {
    return `(LOWER(${supplierText}) LIKE ${like} ESCAPE '\\' OR LOWER(COALESCE(${laborSupplierNotesExpr}, '')) LIKE ${like} ESCAPE '\\')`
  }
  if (scope === 'requirements') return `(LOWER(${requirementsText}) LIKE ${like} ESCAPE '\\')`
  if (scope === 'materialStyle') return `(LOWER(${materialText}) LIKE ${like} ESCAPE '\\' OR LOWER(${styleText}) LIKE ${like} ESCAPE '\\')`
  if (scope === 'person') {
    return `(LOWER(${salespersonText}) LIKE ${like} ESCAPE '\\' OR LOWER(COALESCE(quoter.name, '')) LIKE ${like} ESCAPE '\\' OR LOWER(COALESCE(purchaser.name, '')) LIKE ${like} ESCAPE '\\')`
  }
  if (scope === 'id') {
    const idMatches = [
      `LOWER(${laborLegacyIdExpr}) LIKE ${like} ESCAPE '\\'`,
      `LOWER(${relatedQuoteText}) LIKE ${like} ESCAPE '\\'`,
      ...internalRecordIdMatches('labor', term, like),
    ]
    const relatedBiz = relatedQuoteBusinessIdSearchSql(term, addValue, true)
    if (relatedBiz) idMatches.push(relatedBiz)
    const businessId = businessRecordIdPrefixSql('labor', 'l.id', term, addValue, { allowAnyTerm: true })
    if (businessId) idMatches.push(businessId)
    return `(${idMatches.join(' OR ')})`
  }
  const matches = [
    `${laborSearchExpression} LIKE ${like} ESCAPE '\\'`,
    ...internalRecordIdMatches('labor', term, like),
  ]
  const relatedBiz = relatedQuoteBusinessIdSearchSql(term, addValue)
  if (relatedBiz) matches.push(relatedBiz)
  const businessId = businessRecordIdPrefixSql('labor', 'l.id', term, addValue)
  if (businessId) matches.push(businessId)
  return `(${matches.join(' OR ')})`
}

export function contractSearchCondition(term: string, addValue: (value: string) => string, searchScope = 'all') {
  const scope = normalizeWorkspaceSearchScope('contract', searchScope)
  const escaped = escapeLikePattern(term)
  const like = addValue(`%${escaped}%`)
  if (scope === 'sku') return `(LOWER(${skuText}) LIKE ${like} ESCAPE '\\')`
  if (scope === 'supplier') return `(LOWER(${supplierText}) LIKE ${like} ESCAPE '\\')`
  if (scope === 'requirements') return `(LOWER(${requirementsText}) LIKE ${like} ESCAPE '\\')`
  if (scope === 'materialStyle') return `(LOWER(${materialText}) LIKE ${like} ESCAPE '\\' OR LOWER(${styleText}) LIKE ${like} ESCAPE '\\')`
  if (scope === 'person') {
    return `(LOWER(COALESCE(quoter.name, '')) LIKE ${like} ESCAPE '\\' OR LOWER(COALESCE(purchaser.name, '')) LIKE ${like} ESCAPE '\\')`
  }
  if (scope === 'id') {
    const idMatches = [...internalRecordIdMatches('contract', term, like)]
    const businessId = businessRecordIdPrefixSql('contract', 'c.id', term, addValue, { allowAnyTerm: true })
    if (businessId) idMatches.push(businessId)
    const linkedBusinessId = linkedContractRecordIdSql(term, addValue)
    if (linkedBusinessId) idMatches.push(linkedBusinessId)
    return idMatches.length ? `(${idMatches.join(' OR ')})` : 'FALSE'
  }
  const matches = [
    `${contractSearchExpression} LIKE ${like} ESCAPE '\\'`,
    ...internalRecordIdMatches('contract', term, like),
  ]
  const businessId = businessRecordIdPrefixSql('contract', 'c.id', term, addValue)
  if (businessId) matches.push(businessId)
  const linkedBusinessId = linkedContractRecordIdSql(term, addValue)
  if (linkedBusinessId) matches.push(linkedBusinessId)
  return `(${matches.join(' OR ')})`
}

// A purchaser often searches with the labor or production number shown in a
// notification. Match those linked business numbers as well so the related
// contract can still be found without knowing its HT number in advance.
function linkedContractRecordIdSql(term: string, addValue: (value: string) => string) {
  const clauses: string[] = []
  const laborId = businessRecordIdPrefixSql('labor', 'l.id', term, addValue)
  if (laborId) clauses.push(laborId)
  const productionId = businessRecordIdPrefixSql('production', 'production_order.production_order_id', term, addValue)
  if (productionId) clauses.push(productionId)
  return clauses.length ? `(${clauses.join(' OR ')})` : null
}

export function laborSearchRankSql(terms: readonly string[], addValue: (value: string) => string, searchScope = 'all') {
  const primary = terms[0]
  if (!primary) return null
  const scope = normalizeWorkspaceSearchScope('labor', searchScope)
  if (scope === 'requirements') return null
  const exact = addValue(primary)
  const escaped = escapeLikePattern(primary)
  const prefix = addValue(`${escaped}%`)
  const contains = addValue(`%${escaped}%`)
  if (scope === 'supplier') {
    return `CASE WHEN LOWER(${supplierText}) = ${exact} THEN 0 WHEN LOWER(${supplierText}) LIKE ${prefix} ESCAPE '\\' THEN 1 WHEN LOWER(${supplierText}) LIKE ${contains} ESCAPE '\\' THEN 2 ELSE 3 END`
  }
  const exactId = businessRecordIdExactSql('labor', 'l.id', primary, addValue)
  const prefixId = businessRecordIdPrefixSql('labor', 'l.id', primary, addValue, { allowAnyTerm: scope === 'id' })
  const exactClauses = [
    `LOWER(${skuText}) = ${exact}`,
    `LOWER(${laborLegacyIdExpr}) = ${exact}`,
    `LOWER(${relatedQuoteText}) = ${exact}`,
    ...(exactId ? [exactId] : []),
  ]
  const prefixClauses = [
    `LOWER(${skuText}) LIKE ${prefix} ESCAPE '\\'`,
    `LOWER(${laborLegacyIdExpr}) LIKE ${prefix} ESCAPE '\\'`,
    `LOWER(${relatedQuoteText}) LIKE ${prefix} ESCAPE '\\'`,
    ...(prefixId ? [prefixId] : []),
  ]
  const structuredClauses = [
    `LOWER(${skuText}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${laborLegacyIdExpr}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${relatedQuoteText}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${supplierText}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${salespersonText}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(COALESCE(quoter.name, '')) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(COALESCE(purchaser.name, '')) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${materialText}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${styleText}) LIKE ${contains} ESCAPE '\\'`,
  ]
  return `CASE WHEN ${exactClauses.join(' OR ')} THEN 0 WHEN ${prefixClauses.join(' OR ')} THEN 1 WHEN ${structuredClauses.join(' OR ')} THEN 2 ELSE 3 END`
}

export function contractSearchRankSql(terms: readonly string[], addValue: (value: string) => string, searchScope = 'all') {
  const primary = terms[0]
  if (!primary) return null
  const scope = normalizeWorkspaceSearchScope('contract', searchScope)
  if (scope === 'requirements') return null
  const exact = addValue(primary)
  const escaped = escapeLikePattern(primary)
  const prefix = addValue(`${escaped}%`)
  const contains = addValue(`%${escaped}%`)
  if (scope === 'supplier') {
    return `CASE WHEN LOWER(${supplierText}) = ${exact} THEN 0 WHEN LOWER(${supplierText}) LIKE ${prefix} ESCAPE '\\' THEN 1 ELSE 2 END`
  }
  const exactId = businessRecordIdExactSql('contract', 'c.id', primary, addValue)
  const prefixId = businessRecordIdPrefixSql('contract', 'c.id', primary, addValue, { allowAnyTerm: scope === 'id' })
  const exactClauses = [`LOWER(${skuText}) = ${exact}`, ...(exactId ? [exactId] : [])]
  const prefixClauses = [`LOWER(${skuText}) LIKE ${prefix} ESCAPE '\\'`, ...(prefixId ? [prefixId] : [])]
  const structuredClauses = [
    `LOWER(${skuText}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${supplierText}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(COALESCE(quoter.name, '')) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(COALESCE(purchaser.name, '')) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${materialText}) LIKE ${contains} ESCAPE '\\'`,
    `LOWER(${styleText}) LIKE ${contains} ESCAPE '\\'`,
  ]
  return `CASE WHEN ${exactClauses.join(' OR ')} THEN 0 WHEN ${prefixClauses.join(' OR ')} THEN 1 WHEN ${structuredClauses.join(' OR ')} THEN 2 ELSE 3 END`
}

export function parseLaborColumnFilters(value: string | undefined) {
  return parseColumnFilters(value, laborColumnFilterFieldTypes)
}

export function parseContractColumnFilters(value: string | undefined) {
  return parseColumnFilters(value, contractColumnFilterFieldTypes)?.map((filter) => filter.field === 'contractStatus'
    ? { ...filter, values: [...new Set(filter.values.map(normalizeContractStatusFilterValue))] }
    : filter) ?? null
}

export function parseWorkspaceSearchTerms(value: string | undefined) {
  return parseSearchTerms((value ?? '').trim().slice(0, 100))
}

export function parseListPage(query: Pick<WorkspaceListQuery, 'page' | 'pageSize'>) {
  return {
    page: parsePositiveInt(query.page, 1, 100000),
    pageSize: parsePositiveInt(query.pageSize, 10, WORKSPACE_MAX_PAGE_SIZE),
  }
}

export function parseSortField<Field extends string>(sortField: string | undefined, expressions: Record<Field, string>): Field | null | undefined {
  if (!sortField) return undefined
  return sortField in expressions ? sortField as Field : null
}
