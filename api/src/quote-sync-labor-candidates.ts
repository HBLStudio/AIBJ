import type { Pool } from 'pg'
import { businessRecordIdJoin } from './business-record-ids.js'
import { quoteSyncMaterialsFor } from '../../shared/quote-sync.js'
import { laborListStatusSql } from './contract-void-status.js'
import { laborSyncCandidateExpressions as expressions, laborSyncCandidateFromSql, laborSyncCandidateMaterialSql, laborSyncCandidateSearchCondition, laborSyncCandidateStyleSql } from './labor-sync-utils.js'
import { parsePositiveInt, parseQuoteSearchTerms } from './quote-list-query.js'
import { syncCandidateFilterConditions } from './quote-sync-utils.js'
import type { parseSyncCandidateColumnFilters, SyncCandidateColumn } from './sync-candidate-query.js'
import { testRecordListSql, testRecordScopeError, testRecordScopedListSql } from './test-record-scope.js'

export async function quoteSyncLaborCandidates(pool: Pool, input: {
  material: string
  style: string
  query: { scope?: string; page?: string; pageSize?: string; sortField?: string; sortDirection?: string; query?: string }
  unionId: string
  filters: NonNullable<ReturnType<typeof parseSyncCandidateColumnFilters>>
}) {
  const { query } = input
  const scopeError = testRecordScopeError(query.scope, input.unionId)
  if (scopeError) throw new Error(scopeError.error)
  const page = parsePositiveInt(query.page, 1, 10_000)
  const pageSize = parsePositiveInt(query.pageSize, 20, 100)
  const sortField = query.sortField && Object.hasOwn(expressions, query.sortField) ? query.sortField as SyncCandidateColumn : '最后修改'
  const direction = query.sortDirection === 'asc' ? 'ASC' : 'DESC'
  const values: string[] = [input.style]
  const addValue = (value: string) => { values.push(value); return `$${values.length}` }
  const conditions = [
    'l.deleted_at IS NULL', 'pq.deleted_at IS NULL',
    testRecordListSql('pq', query.scope, input.unionId),
    `${laborSyncCandidateStyleSql} = $1`,
    `${laborSyncCandidateMaterialSql} IN (${quoteSyncMaterialsFor(input.material).map(addValue).join(', ')})`,
    ...syncCandidateFilterConditions(input.filters, addValue, expressions),
  ]
  for (const term of parseQuoteSearchTerms(query.query)) conditions.push(laborSyncCandidateSearchCondition(term, addValue))
  const from = `FROM ${laborSyncCandidateFromSql} WHERE ${conditions.join(' AND ')}`
  const count = await pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total ${from}`, values)
  const list = await pool.query(
    `SELECT l.id, pq.feishu_record_id, labor_business.business_id AS business_id, ${expressions.客户} AS customer, (${laborListStatusSql}) AS status,
            ${expressions.产品描述} AS description, l.updated_at
       FROM ${laborSyncCandidateFromSql}
       ${businessRecordIdJoin('labor_business', 'labor', 'l.id')}
       WHERE ${conditions.join(' AND ')}
       ORDER BY ${expressions[sortField]} ${direction}, l.id DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, String(pageSize), String((page - 1) * pageSize)],
  )
  return { page, pageSize, total: Number(count.rows[0]?.total ?? 0), candidates: list.rows.map((row) => ({
    recordId: row.feishu_record_id ?? row.id, feishuRecordId: row.feishu_record_id ?? null, businessId: row.business_id ?? null, localId: row.id, customer: row.customer || '未填写',
    status: row.status, description: row.description, updatedAt: row.updated_at,
  })) }
}
