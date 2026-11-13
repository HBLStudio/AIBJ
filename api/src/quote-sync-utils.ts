import type { QuoteScope } from './quote-access.js'
import { businessRecordIdPrefixSql, businessRecordIdSql } from './business-record-ids.js'
import type { SyncCandidateColumn } from './sync-candidate-query.js'
import { parseQuotePayload } from './quote-payload.js'
import { quoteCastingWeightValue } from '../../shared/quote-casting-weight.js'
import { quoteProductFieldValue } from '../../shared/quote-product-fields.js'
import { mergeQuoteSyncDetailRows, isQuoteSyncMaterial, quoteSyncMaterialsFor, sameQuoteSyncMaterialGroup } from '../../shared/quote-sync.js'
import { normalizeStoredDetailRows } from './quote-details.js'
import { storedMaterialSql } from './stored-material-sql.js'

const SALES_SYNC_GROUPS = new Set(['链条明细', '配件明细', '石头明细', '珍珠费'])

export function quoteSyncTargetError(material: string, style: string) {
  if (!isQuoteSyncMaterial(material)) return 'sync_material_not_allowed'
  if (!style.trim()) return 'sync_material_style_mismatch'
  return null
}

export function mergeQuoteSyncStoredRows(
  targetRows: unknown,
  sourceRows: unknown,
  targetMaterial: string,
  targetStyle: string,
  sourceMaterial: string = targetMaterial,
) {
  return mergeQuoteSyncDetailRows(
    normalizeStoredDetailRows(targetRows),
    normalizeStoredDetailRows(sourceRows),
    targetMaterial,
    targetStyle,
    sourceMaterial,
  )
}

export function quoteSyncPairError(targetMaterial: string, targetStyle: string, sourceMaterial: string, sourceStyle: string) {
  return quoteSyncTargetError(targetMaterial, targetStyle)
    ?? quoteSyncTargetError(sourceMaterial, sourceStyle)
    ?? (targetStyle.trim() !== sourceStyle.trim() ? 'sync_material_style_mismatch' : null)
    ?? (sameQuoteSyncMaterialGroup(targetMaterial, sourceMaterial) ? null : 'sync_material_group_mismatch')
}

export function quoteSyncMaterialSqlCondition(addValue: (value: string) => string, material: string) {
  const materials = quoteSyncMaterialsFor(material)
  if (!materials.length) return 'FALSE'
  return `${storedMaterialSql("q.payload #>> '{fields,材质}'")} IN (${materials.map((item) => addValue(item)).join(', ')})`
}

export const syncCandidateExpressions: Record<SyncCandidateColumn, string> = {
  客户: `COALESCE(q.payload #>> '{fields,客户名称}', '')`,
  '系统 ID': `COALESCE(${businessRecordIdSql('quotation', 'q.id')}, '')`,
  '多维表格记录 ID': `COALESCE(q.feishu_record_id, '')`,
  业务状态: `CASE q.status WHEN 'business_confirmation' THEN '业务确认' WHEN 'quote_review' THEN '报价审核' WHEN 'approved' THEN '审核通过' WHEN 'returned' THEN '退回业务' ELSE '' END`,
  最后修改: `TO_CHAR(q.updated_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI:SS')`,
  产品描述: `COALESCE(q.payload #>> '{fields,产品描述}', '')`,
}

const quoteSyncCandidateSearchSql = `LOWER(CONCAT_WS(' ', q.feishu_record_id, ${syncCandidateExpressions.客户}, ${syncCandidateExpressions.业务状态}, ${syncCandidateExpressions.产品描述}))`

export function quoteSyncCandidateSearchCondition(term: string, addValue: (value: string) => string) {
  const like = addValue(`%${term}%`)
  const businessId = businessRecordIdPrefixSql('quotation', 'q.id', term, addValue)
  return `(${quoteSyncCandidateSearchSql} LIKE ${like}${businessId ? ` OR ${businessId}` : ''})`
}

export function syncCandidateFilterConditions(
  filters: Array<{ field: SyncCandidateColumn; values: string[]; empty?: 'empty' | 'not_empty' }>,
  addValue: (value: string) => string,
  expressions: Record<SyncCandidateColumn, string> = syncCandidateExpressions,
) {
  return filters.map((filter) => {
    const expression = expressions[filter.field]
    const notEmpty = `NULLIF(BTRIM(${expression}), '') IS NOT NULL`
    if (filter.empty === 'empty') return `NOT (${notEmpty})`
    if (filter.empty === 'not_empty') return notEmpty
    return `(${filter.values.map((value) => `${expression} ILIKE ${addValue(`%${value}%`)}`).join(' OR ')})`
  })
}

export function syncRowsForScope(rows: unknown[], scope: Pick<QuoteScope, 'hasSalesRole' | 'hasQuoterRole' | 'isSuperAdmin'>) {
  const salesOnly = scope.hasSalesRole && !scope.hasQuoterRole && !scope.isSuperAdmin
  if (!salesOnly) return rows
  return rows.filter((row) => row && typeof row === 'object' && SALES_SYNC_GROUPS.has(String((row as Record<string, unknown>).groupKey ?? '')))
}

export function quoteFieldText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim()
  if (Array.isArray(value)) return quoteFieldText(value[0])
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return quoteFieldText(item.text ?? item.name ?? item.value)
  }
  return ''
}

export function quoteFieldsOf(row: { payload?: unknown }) {
  const payload = parseQuotePayload(row.payload)
  return { payload, fields: payload.fields }
}

export function syncProductPreview(fields: Record<string, unknown>) {
  return {
    customer: quoteFieldText(fields.客户名称),
    specification: quoteFieldText(quoteProductFieldValue(fields, '规格')),
    qualityRequirement: quoteFieldText(quoteProductFieldValue(fields, '品质要求')),
    castingWeight: quoteFieldText(quoteCastingWeightValue(fields)),
  }
}
