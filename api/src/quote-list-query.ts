import {
  buildStatusWheres,
  fieldTypesFromExpressions,
  isIsoDateValue,
  parseColumnFilters,
  parseListJsonArray,
  parsePositiveInt,
  parseSearchTerms,
  MAX_LIST_FILTER_VALUE_LENGTH,
  type ColumnDateOperator,
  type ColumnFilterType,
  type ColumnNumberOperator,
  type ParsedColumnFilter,
} from './list-column-filters.js'
import { quoteOrderStatusFilterSql, quoteOrderStatusSql, quoteSentFilterSql, relatedOrderStatusOptions } from './related-order-status.js'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options.js'
import { quoteDesignSalespersonSql } from './quote-design-view.js'
import { businessRecordIdExactSql, businessRecordIdPrefixSql } from './business-record-ids.js'
import { escapeLikePattern, looksLikeFeishuRecordIdTerm, looksLikeUuidTerm, normalizeWorkspaceSearchScope } from '../../shared/workspace-search.js'

const quoteRecognitionStatusOptions = ['识别中', '识别成功', '识别失败'] as const

export type QuoteListQuery = {
  scope?: string
  page?: string
  pageSize?: string
  afterId?: string
  query?: string
  searchScope?: string
  status?: string
  material?: string
  salesperson?: string
  quoter?: string
  recognitionStatus?: string
  sortField?: string
  sortDirection?: string
  columnFilterLogic?: string
  filterLogic?: string
  filterRules?: string
  sortRules?: string
  columnFilters?: string
  idsOnly?: string
  idsPageSize?: string
}

export const quoteStatusValues: Record<string, string | null> = {
  all: null,
  design: '__design__',
  业务确认: 'business_confirmation',
  业务审核中: 'business_confirmation',
  报价审核: 'quote_review',
  报价核算中: 'quote_review',
  审核通过: 'approved',
  报价已通过: 'approved',
  退回业务: 'returned',
  退回提交: 'returned',
  recognizing: '__recognizing__',
  sent: '__sent__',
  legacy_import: '__legacy_import__',
  production_ordered: '__production_ordered__',
}

const quoteImagePresenceExpression = `CASE WHEN jsonb_typeof(q.payload->'fields'->'产品图片') = 'array' AND jsonb_array_length(COALESCE(q.payload->'fields'->'产品图片', '[]'::jsonb)) > 0 THEN '1' ELSE '' END`

const quoteLatestCalculationInputsSql = `(SELECT c.inputs FROM quote_calculations c WHERE c.quote_id = q.id ORDER BY c.version DESC, c.created_at DESC, c.id DESC LIMIT 1)`
const quoteLatestCalculationResultSql = `(SELECT c.result_amount FROM quote_calculations c WHERE c.quote_id = q.id ORDER BY c.version DESC, c.created_at DESC, c.id DESC LIMIT 1)`

function quoteJsonNumericSql(...expressions: string[]) {
  return `NULLIF(regexp_replace(COALESCE(${expressions.map((expression) => `NULLIF(${expression}, '')`).join(', ')}, ''), '[^0-9.-]', '', 'g'), '')::numeric`
}

export const quoteMetalPriceSql = quoteJsonNumericSql(
  `${quoteLatestCalculationInputsSql} #>> '{inputs,fields,足金金价}'`,
  `q.payload #>> '{fields,足金金价}'`,
  `${quoteLatestCalculationInputsSql} #>> '{inputs,fields,银价}'`,
  `q.payload #>> '{fields,银价}'`,
)
export const quotePurchaseCostSql = `COALESCE(NULLIF(${quoteLatestCalculationResultSql}, 0), ${quoteJsonNumericSql(`q.payload #>> '{fields,采购成本}'`)})`
export const quoteDesignFeesSql = quoteJsonNumericSql(
  `${quoteLatestCalculationInputsSql} #>> '{breakdown,版费}'`,
  `${quoteLatestCalculationInputsSql} #>> '{inputs,fields,版费}'`,
  `q.payload #>> '{fields,版费}'`,
  `${quoteLatestCalculationInputsSql} #>> '{inputs,fields,画图费}'`,
  `q.payload #>> '{fields,画图费}'`,
)

export const quoteSortExpressions: Record<string, string> = {
  customer: `COALESCE(q.payload #>> '{fields,客户名称}', '')`,
  sku: `COALESCE(q.payload #>> '{fields,SKU}', '')`,
  legacySystemId: `COALESCE(q.payload #>> '{fields,旧系统ID}', '')`,
  style: `COALESCE(q.payload #>> '{fields,款式}', '')`,
  material: `COALESCE(q.payload #>> '{fields,材质}', '')`,
  materialStyle: `CONCAT_WS('·', NULLIF(BTRIM(COALESCE(q.payload #>> '{fields,材质}', '')), ''), NULLIF(BTRIM(COALESCE(q.payload #>> '{fields,款式}', '')), ''))`,
  description: `COALESCE(q.payload #>> '{fields,产品描述}', '')`,
  amount: 'q.final_amount',
  status: 'q.status',
  orderStatus: quoteOrderStatusSql(),
  salesperson: `COALESCE(q.payload #>> '{fields,业务员,0,name}', q.payload #>> '{fields,业务员}', '')`,
  quoter: `COALESCE(q.payload #>> '{fields,报价员,0,name}', q.payload #>> '{fields,报价员}', '')`,
  submittedAt: 'q.created_at',
  reviewSubmittedAt: 'q.review_submitted_at',
  image: `CASE WHEN jsonb_typeof(q.payload->'fields'->'产品图片') = 'array' AND jsonb_array_length(COALESCE(q.payload->'fields'->'产品图片', '[]'::jsonb)) > 0 THEN 1 ELSE 0 END`,
  approvedAt: `(SELECT MAX(a.created_at) FROM audit_logs a WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.approve')`,
  totalWeight: `CASE WHEN EXISTS (
    SELECT 1 FROM quote_calculations calculation_filter
    WHERE calculation_filter.quote_id = q.id AND calculation_filter.inputs IS NOT NULL
  ) THEN 1 ELSE 0 END`,
  metalPrice: quoteMetalPriceSql,
  purchaseCost: quotePurchaseCostSql,
  designFees: quoteDesignFeesSql,
  recognitionStatus: `COALESCE(q.payload #>> '{fields,识别状态}', '')`,
}

const quoteTotalWeightPresenceExpression = `CASE WHEN EXISTS (
  SELECT 1 FROM quote_calculations calculation_filter
  WHERE calculation_filter.quote_id = q.id AND calculation_filter.inputs IS NOT NULL
) THEN '已计算' ELSE '' END`

export const quoteFilterExpressions: Record<string, { expression: string; kind: 'text' | 'date' }> = {
  material: { expression: `COALESCE(q.payload #>> '{fields,材质}', '')`, kind: 'text' },
  style: { expression: `COALESCE(q.payload #>> '{fields,款式}', '')`, kind: 'text' },
  description: { expression: `COALESCE(q.payload #>> '{fields,产品描述}', '')`, kind: 'text' },
  customer: { expression: `COALESCE(q.payload #>> '{fields,客户名称}', '')`, kind: 'text' },
  sku: { expression: `COALESCE(q.payload #>> '{fields,SKU}', '')`, kind: 'text' },
  legacySystemId: { expression: `COALESCE(q.payload #>> '{fields,旧系统ID}', '')`, kind: 'text' },
  status: { expression: `CASE q.status WHEN 'business_confirmation' THEN '业务确认' WHEN 'quote_review' THEN '报价审核' WHEN 'approved' THEN '审核通过' WHEN 'returned' THEN '退回业务' ELSE '' END`, kind: 'text' },
  salesperson: { expression: `COALESCE(q.payload #>> '{fields,业务员,0,name}', q.payload #>> '{fields,业务员}', '')`, kind: 'text' },
  quoter: { expression: `COALESCE(q.payload #>> '{fields,报价员,0,name}', q.payload #>> '{fields,报价员}', '')`, kind: 'text' },
  submittedAt: { expression: `(q.created_at AT TIME ZONE 'Asia/Shanghai')`, kind: 'date' },
  reviewSubmittedAt: { expression: `(q.review_submitted_at AT TIME ZONE 'Asia/Shanghai')`, kind: 'date' },
  recognitionStatus: { expression: `COALESCE(q.payload #>> '{fields,识别状态}', '')`, kind: 'text' },
}

export type QuoteFilterOperator = 'equals' | 'notEquals' | 'contains' | 'notContains' | 'isEmpty' | 'isNotEmpty' | 'before' | 'after' | 'onOrBefore' | 'onOrAfter'
export type QuoteFilterRule = { field: keyof typeof quoteFilterExpressions; operator: QuoteFilterOperator; value?: string }
export type QuoteSortRule = { field: keyof typeof quoteSortExpressions; direction: 'asc' | 'desc' }

export const quoteColumnFilterExpressions = {
  image: { expression: quoteImagePresenceExpression, type: 'image' },
  style: { expression: quoteFilterExpressions.style.expression, type: 'select', options: STYLE_OPTIONS },
  material: { expression: quoteFilterExpressions.material.expression, type: 'select', options: MATERIAL_OPTIONS },
  materialStyle: {
    expression: quoteFilterExpressions.material.expression,
    secondaryExpression: quoteFilterExpressions.style.expression,
    type: 'dualSelect',
  },
  description: { expression: quoteFilterExpressions.description.expression, type: 'text' },
  customer: { expression: quoteFilterExpressions.customer.expression, type: 'text' },
  sku: { expression: quoteFilterExpressions.sku.expression, type: 'text' },
  legacySystemId: { expression: quoteFilterExpressions.legacySystemId.expression, type: 'text' },
  amount: { expression: `COALESCE(q.final_amount::text, '')`, type: 'text' },
  status: { expression: quoteFilterExpressions.status.expression, type: 'select', options: ['业务确认', '报价审核', '审核通过', '退回业务'] },
  orderStatus: { expression: `COALESCE(${quoteOrderStatusSql()}, '')`, type: 'select', options: relatedOrderStatusOptions, selectFilterSql: quoteOrderStatusFilterSql, alwaysNonEmpty: true },
  salesperson: { expression: quoteFilterExpressions.salesperson.expression, type: 'select', optionRoles: ['sales', 'super_admin'] },
  quoter: { expression: quoteFilterExpressions.quoter.expression, type: 'select', optionRoles: ['quoter', 'super_admin'] },
  submittedAt: { expression: `(q.created_at AT TIME ZONE 'Asia/Shanghai')`, type: 'date' },
  reviewSubmittedAt: { expression: `(q.review_submitted_at AT TIME ZONE 'Asia/Shanghai')`, type: 'date' },
  approvedAt: { expression: `(SELECT MAX(a.created_at) AT TIME ZONE 'Asia/Shanghai' FROM audit_logs a WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.approve')`, type: 'date' },
  totalWeight: { expression: quoteTotalWeightPresenceExpression, type: 'select', options: ['已计算'] },
  metalPrice: { expression: quoteMetalPriceSql, type: 'number' },
  purchaseCost: { expression: quotePurchaseCostSql, type: 'number' },
  designFees: { expression: quoteDesignFeesSql, type: 'number' },
  recognitionStatus: { expression: quoteFilterExpressions.recognitionStatus.expression, type: 'select', options: quoteRecognitionStatusOptions },
} as const

export type QuoteColumnFilterField = keyof typeof quoteColumnFilterExpressions
export type QuoteColumnDateOperator = ColumnDateOperator
export type QuoteColumnNumberOperator = ColumnNumberOperator
export type QuoteColumnFilter = ParsedColumnFilter<QuoteColumnFilterField>

const quoteColumnFilterFieldTypes = fieldTypesFromExpressions(quoteColumnFilterExpressions) as Record<QuoteColumnFilterField, ColumnFilterType>
const filterOperators = new Set<QuoteFilterOperator>(['equals', 'notEquals', 'contains', 'notContains', 'isEmpty', 'isNotEmpty', 'before', 'after', 'onOrBefore', 'onOrAfter'])
const dateOperators = new Set<QuoteFilterOperator>(['equals', 'notEquals', 'isEmpty', 'isNotEmpty', 'before', 'after', 'onOrBefore', 'onOrAfter'])
const textOperators = new Set<QuoteFilterOperator>(['equals', 'notEquals', 'contains', 'notContains', 'isEmpty', 'isNotEmpty'])

export const quoteSearchExpression = `LOWER(
      COALESCE(q.id::text, '') || ' ' ||
      COALESCE(q.feishu_record_id, '') || ' ' ||
      COALESCE(q.payload #>> '{fields,SKU}', '') || ' ' ||
      COALESCE(q.payload #>> '{fields,客户名称}', '') || ' ' ||
      COALESCE(q.payload #>> '{fields,产品描述}', '') || ' ' ||
      COALESCE(q.payload #>> '{fields,款式}', '') || ' ' ||
      COALESCE(q.payload #>> '{fields,材质}', '') || ' ' ||
      COALESCE(COALESCE(q.payload #>> '{fields,业务员,0,name}', q.payload #>> '{fields,业务员}'), '')
    )`
const quoteLegacyIdSearchSql = `LOWER(COALESCE(q.payload #>> '{fields,旧系统ID}', ''))`
const quoteQuoterSearchSql = `LOWER(COALESCE(COALESCE(q.payload #>> '{fields,报价员,0,name}', q.payload #>> '{fields,报价员}'), ''))`
const quoteSkuSearchSql = `LOWER(COALESCE(q.payload #>> '{fields,SKU}', ''))`
const quoteCustomerSearchSql = `LOWER(COALESCE(q.payload #>> '{fields,客户名称}', ''))`
const quoteDescriptionSearchSql = `LOWER(COALESCE(q.payload #>> '{fields,产品描述}', ''))`
const quoteMaterialSearchSql = `LOWER(COALESCE(q.payload #>> '{fields,材质}', ''))`
const quoteStyleSearchSql = `LOWER(COALESCE(q.payload #>> '{fields,款式}', ''))`
const quoteSalespersonSearchSql = `LOWER(COALESCE(COALESCE(q.payload #>> '{fields,业务员,0,name}', q.payload #>> '{fields,业务员}'), ''))`
const quoteBusinessTextSearchSql = `LOWER(
      COALESCE(q.payload #>> '{fields,SKU}', '') || ' ' ||
      COALESCE(q.payload #>> '{fields,客户名称}', '') || ' ' ||
      COALESCE(q.payload #>> '{fields,产品描述}', '') || ' ' ||
      COALESCE(q.payload #>> '{fields,款式}', '') || ' ' ||
      COALESCE(q.payload #>> '{fields,材质}', '') || ' ' ||
      COALESCE(COALESCE(q.payload #>> '{fields,业务员,0,name}', q.payload #>> '{fields,业务员}'), '')
    )`

export function quoteSearchCondition(term: string, addValue: (value: string) => string, searchScope = 'all') {
  const scope = normalizeWorkspaceSearchScope('quotation', searchScope)
  const escaped = escapeLikePattern(term)
  const like = addValue(`%${escaped}%`)
  if (scope === 'sku') return `(${quoteSkuSearchSql} LIKE ${like} ESCAPE '\\')`
  if (scope === 'customer') return `(${quoteCustomerSearchSql} LIKE ${like} ESCAPE '\\')`
  if (scope === 'description') return `(${quoteDescriptionSearchSql} LIKE ${like} ESCAPE '\\')`
  if (scope === 'materialStyle') return `(${quoteMaterialSearchSql} LIKE ${like} ESCAPE '\\' OR ${quoteStyleSearchSql} LIKE ${like} ESCAPE '\\')`
  if (scope === 'person') return `(${quoteSalespersonSearchSql} LIKE ${like} ESCAPE '\\' OR ${quoteQuoterSearchSql} LIKE ${like} ESCAPE '\\')`
  if (scope === 'id') {
    const idMatches = [`${quoteLegacyIdSearchSql} LIKE ${like} ESCAPE '\\'`]
    if (looksLikeUuidTerm(term)) idMatches.push(`LOWER(q.id::text) LIKE ${like} ESCAPE '\\'`)
    if (looksLikeFeishuRecordIdTerm(term)) idMatches.push(`LOWER(COALESCE(q.feishu_record_id, '')) LIKE ${like} ESCAPE '\\'`)
    const businessId = businessRecordIdPrefixSql('quotation', 'q.id', term, addValue, { allowAnyTerm: true })
    if (businessId) idMatches.push(businessId)
    return `(${idMatches.join(' OR ')})`
  }
  const matches = [
    `(${quoteSearchExpression} LIKE ${like} ESCAPE '\\' AND ${quoteBusinessTextSearchSql} LIKE ${like} ESCAPE '\\')`,
    `${quoteLegacyIdSearchSql} LIKE ${like} ESCAPE '\\'`,
    `${quoteQuoterSearchSql} LIKE ${like} ESCAPE '\\'`,
  ]
  if (looksLikeUuidTerm(term)) matches.push(`LOWER(q.id::text) LIKE ${like} ESCAPE '\\'`)
  if (looksLikeFeishuRecordIdTerm(term)) matches.push(`LOWER(COALESCE(q.feishu_record_id, '')) LIKE ${like} ESCAPE '\\'`)
  const businessId = businessRecordIdPrefixSql('quotation', 'q.id', term, addValue)
  if (businessId) matches.push(businessId)
  return `(${matches.join(' OR ')})`
}

export function quoteSearchRankSql(terms: readonly string[], addValue: (value: string) => string, searchScope = 'all') {
  const primary = terms[0]
  if (!primary) return null
  const scope = normalizeWorkspaceSearchScope('quotation', searchScope)
  const exact = addValue(primary)
  const escaped = escapeLikePattern(primary)
  const prefix = addValue(`${escaped}%`)
  const contains = addValue(`%${escaped}%`)
  if (scope === 'customer') {
    return `CASE WHEN ${quoteCustomerSearchSql} = ${exact} THEN 0 WHEN ${quoteCustomerSearchSql} LIKE ${prefix} ESCAPE '\\' THEN 1 ELSE 2 END`
  }
  if (scope === 'description') return null
  const exactId = businessRecordIdExactSql('quotation', 'q.id', primary, addValue)
  const prefixId = businessRecordIdPrefixSql('quotation', 'q.id', primary, addValue, { allowAnyTerm: scope === 'id' })
  const exactClauses = [`${quoteSkuSearchSql} = ${exact}`, `${quoteLegacyIdSearchSql} = ${exact}`, ...(exactId ? [exactId] : [])]
  const prefixClauses = [`${quoteSkuSearchSql} LIKE ${prefix} ESCAPE '\\'`, `${quoteLegacyIdSearchSql} LIKE ${prefix} ESCAPE '\\'`, ...(prefixId ? [prefixId] : [])]
  const structuredClauses = [
    `${quoteSkuSearchSql} LIKE ${contains} ESCAPE '\\'`,
    `${quoteLegacyIdSearchSql} LIKE ${contains} ESCAPE '\\'`,
    `${quoteCustomerSearchSql} LIKE ${contains} ESCAPE '\\'`,
    `${quoteSalespersonSearchSql} LIKE ${contains} ESCAPE '\\'`,
    `${quoteQuoterSearchSql} LIKE ${contains} ESCAPE '\\'`,
    `${quoteMaterialSearchSql} LIKE ${contains} ESCAPE '\\'`,
    `${quoteStyleSearchSql} LIKE ${contains} ESCAPE '\\'`,
  ]
  return `CASE WHEN ${exactClauses.join(' OR ')} THEN 0 WHEN ${prefixClauses.join(' OR ')} THEN 1 WHEN ${structuredClauses.join(' OR ')} THEN 2 ELSE 3 END`
}

export function parseQuoteSearchTerms(value: string | undefined) {
  return parseSearchTerms(value)
}

export function buildQuoteStatusWheres(baseConditions: string[], status: string | null, addValue: (value: string) => string) {
  if (!status) return buildStatusWheres(baseConditions, 'q.status', null, addValue)
  const viewConditions: Record<string, string> = {
    __design__: quoteDesignSalespersonSql(),
    __recognizing__: `q.payload #>> '{fields,识别状态}' = '识别中'`,
    __sent__: quoteSentFilterSql(),
    __legacy_import__: `NULLIF(BTRIM(q.payload #>> '{fields,旧系统ID}'), '') IS NOT NULL`,
    __production_ordered__: `EXISTS (SELECT 1 FROM production_orders po WHERE po.deleted_at IS NULL AND po.quote_id = q.id)`,
  }
  const condition = viewConditions[status]
  return condition
    ? { listWhere: [...baseConditions, condition].join(' AND '), summaryWhere: baseConditions.join(' AND ') }
    : buildStatusWheres(baseConditions, 'q.status', status, addValue)
}

export { parsePositiveInt }

export function parseQuoteListViewQuery(query: Pick<QuoteListQuery, 'filterLogic' | 'filterRules' | 'sortRules'>) {
  const rawFilters = parseListJsonArray(query.filterRules, 12)
  const rawSorts = parseListJsonArray(query.sortRules, 3)
  if (!rawFilters || !rawSorts) return null
  const filterRules: QuoteFilterRule[] = []
  for (const raw of rawFilters) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const value = raw as Record<string, unknown>
    if (typeof value.field !== 'string' || !(value.field in quoteFilterExpressions) || typeof value.operator !== 'string' || !filterOperators.has(value.operator as QuoteFilterOperator)) return null
    if (value.value !== undefined && typeof value.value !== 'string') return null
    const normalizedValue = typeof value.value === 'string' ? value.value.trim() : ''
    if (normalizedValue.length > MAX_LIST_FILTER_VALUE_LENGTH) return null
    const rule = { field: value.field as keyof typeof quoteFilterExpressions, operator: value.operator as QuoteFilterOperator, value: normalizedValue }
    const field = quoteFilterExpressions[rule.field]
    if (field.kind === 'date' && !dateOperators.has(rule.operator)) return null
    if (field.kind === 'text' && !textOperators.has(rule.operator)) return null
    if (field.kind === 'date' && rule.value && !isIsoDateValue(rule.value)) return null
    if (!['isEmpty', 'isNotEmpty'].includes(rule.operator) && !rule.value) return null
    filterRules.push(rule)
  }
  const sortRules: QuoteSortRule[] = []
  const usedSortFields = new Set<string>()
  for (const raw of rawSorts) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const value = raw as Record<string, unknown>
    if (typeof value.field !== 'string' || !(value.field in quoteSortExpressions) || usedSortFields.has(value.field)) return null
    usedSortFields.add(value.field)
    sortRules.push({ field: value.field as keyof typeof quoteSortExpressions, direction: value.direction === 'asc' ? 'asc' : 'desc' })
  }
  return { filterLogic: query.filterLogic === 'or' ? 'OR' : 'AND', filterRules, sortRules }
}

export function parseQuoteColumnFilters(value: string | undefined) {
  return parseColumnFilters(value, quoteColumnFilterFieldTypes)
}
