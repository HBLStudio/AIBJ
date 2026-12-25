import type { Pool } from 'pg'
import { businessRecordIdPrefixSql, businessRecordIdSql } from './business-record-ids.js'
import { matchingDetailRows } from '../../shared/detail-row-match.js'
import { hasLaborQuoterPowers, laborActionAllowed, laborWithinJobScope } from '../../shared/labor-actions.js'
import { quoteSyncCastingWeight } from './quote-sync-fields.js'
import { laborListStatusSql } from './contract-void-status.js'
import { laborFromSql, laborListMaterialSql, laborListRequirementsSql, laborListStyleSql, payloadFieldTextSql } from './labor-list-query.js'
import { laborRelatedCalculationFields, laborWorkingMaterialStyle } from './labor-material.js'
import { loadLaborFeeDetailRows } from './labor-quote-details.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { laborRelatedQuoteId, loadRelatedQuote } from './labor-workspace-map.js'
import { payloadFields } from './new-quote-fields.js'
import { normalizeStoredDetailRows } from './quote-details.js'
import type { SyncCandidateColumn } from './sync-candidate-query.js'
import { quoteFieldText } from './quote-sync-utils.js'

const LABOR_SYNC_STATUSES = new Set(['报价处理', '退回报价'])

export function laborCanSync(
  roles: Iterable<string>,
  laborStatus: string | null,
  options?: { actorUnionId?: string | null; assignedQuoterUnionId?: string | null },
) {
  const assigned = roles instanceof Set ? roles : new Set(roles)
  if (!hasLaborQuoterPowers(assigned)) return false
  if (!LABOR_SYNC_STATUSES.has(laborStatus ?? '')) return false
  if (!laborWithinJobScope(assigned, laborStatus, options)) return false
  return laborActionAllowed(assigned, 'save', laborStatus, options)
}

export async function laborSyncWorkingPair(pool: Pick<Pool, 'query'>, fields: Record<string, unknown>) {
  let relatedFields: Record<string, unknown> = {}
  let calculationFields: Record<string, unknown> = {}
  if (!quoteFieldText(fields.材质) || !quoteFieldText(fields.款式)) {
    const related = await loadRelatedQuote(pool, laborRelatedQuoteId(fields))
    relatedFields = payloadFields(related?.payload)
    calculationFields = laborRelatedCalculationFields(related)
  }
  return laborWorkingMaterialStyle({ payloadFields: fields, relatedFields, calculationFields })
}

export function laborSyncPairError(
  targetMaterial: string,
  targetStyle: string,
  sourceMaterial: string,
  sourceStyle: string,
) {
  const targetM = targetMaterial.trim()
  const targetS = targetStyle.trim()
  const sourceM = sourceMaterial.trim()
  const sourceS = sourceStyle.trim()
  if (!targetM || !targetS || !sourceM || !sourceS) return 'labor_sync_material_style_mismatch'
  if (targetM !== sourceM || targetS !== sourceS) return 'labor_sync_material_style_mismatch'
  return null
}

export function laborSyncCastingWeight(fields: Record<string, unknown>) {
  return quoteSyncCastingWeight(fields)
}

export function laborSyncDetailRows(sourceRows: unknown, material: string, style: string) {
  return matchingDetailRows(normalizeStoredDetailRows(sourceRows), material, style)
}

export function laborSyncSourceRows(
  loaded: { initialized: boolean; rows: unknown; calculation?: { inputs?: { rows?: unknown } } },
  material: string,
  style: string,
) {
  const snapshot = loaded.calculation?.inputs?.rows
  const raw = loaded.initialized
    ? loaded.rows
    : (Array.isArray(snapshot) && snapshot.length ? snapshot : loaded.rows)
  return laborSyncDetailRows(raw, material, style)
}

const skuText = `COALESCE(${payloadFieldTextSql('pq.payload', 'SKU')}, '')`
const customerText = `COALESCE(${payloadFieldTextSql('pq.payload', '客户名称')}, '')`

export const laborSyncCandidateFromSql = laborFromSql
export const laborSyncCandidateMaterialSql = laborListMaterialSql
export const laborSyncCandidateStyleSql = laborListStyleSql

export const laborSyncCandidateExpressions: Record<SyncCandidateColumn, string> = {
  客户: skuText,
  '系统 ID': `COALESCE(${businessRecordIdSql('labor', 'l.id')}, '')`,
  '多维表格记录 ID': `COALESCE(pq.feishu_record_id, '')`,
  业务状态: `COALESCE(NULLIF(BTRIM(${laborListStatusSql}), ''), '')`,
  最后修改: `TO_CHAR(l.updated_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI:SS')`,
  产品描述: laborListRequirementsSql,
}

export const laborSyncCandidateSearchSql = `LOWER(CONCAT_WS(' ', pq.feishu_record_id, pq.production_record_id, ${skuText}, ${customerText}, ${laborSyncCandidateExpressions.业务状态}, ${laborListRequirementsSql}))`

export function laborSyncCandidateSearchCondition(term: string, addValue: (value: string) => string) {
  const like = addValue(`%${term}%`)
  const businessId = businessRecordIdPrefixSql('labor', 'l.id', term, addValue)
  return `(${laborSyncCandidateSearchSql} LIKE ${like}${businessId ? ` OR ${businessId}` : ''})`
}

export async function loadLaborSyncSourceRows(
  pool: Pick<Pool, 'query'>,
  source: LaborQueryRow,
  material: string,
  style: string,
): Promise<{ sourceFields: Record<string, unknown>; rows: ReturnType<typeof laborSyncDetailRows> }> {
  const sourceFields = payloadFields(source.fields)
  const stored = await pool.query<{ rows: unknown }>(
    'SELECT rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1',
    [source.id],
  )
  const storedRows = stored.rowCount ? stored.rows[0]?.rows : null
  const loaded = await loadLaborFeeDetailRows(pool, {
    relatedQuoteId: laborRelatedQuoteId(sourceFields),
    laborFields: sourceFields,
    storedRows,
    material,
    style,
  })
  const displayedWeight = laborSyncCastingWeight(sourceFields) ?? laborSyncCastingWeight(loaded.calculation.inputs.fields)
  const effectiveSourceFields: Record<string, unknown> = { ...sourceFields, ...(displayedWeight !== null ? { 倒模重量: displayedWeight } : {}) }
  return { sourceFields: effectiveSourceFields, rows: laborSyncSourceRows(loaded, material, style) }
}
