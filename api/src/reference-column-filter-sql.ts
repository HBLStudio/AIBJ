import { duplicateColumnFilters } from './reference-data-duplicate.js'
import { referenceAuditColumnFilters, payloadColumnFilters } from './reference-data-audit.js'
import { referenceColumnFilters, type ReferenceColumnFilter } from './quote-reference-filters.js'

export type ReferenceColumnFilterLogic = 'and' | 'or'

function predicateFromSql(sql: string) {
  return sql.replace(/^\s*AND\s+/i, '').trim()
}

export function referenceColumnFilterSql(
  category: string,
  material: string | null | undefined,
  filters: ReferenceColumnFilter[] | undefined,
  parameterIndex: number,
  duplicateSql: string | null = null,
  logic: ReferenceColumnFilterLogic = 'and',
) {
  const predicates: string[] = []
  const values: unknown[] = []
  for (const filter of (filters ?? []).slice(0, 12)) {
    const payload = referenceColumnFilters(category, material, payloadColumnFilters([filter]), parameterIndex + values.length)
    const audit = referenceAuditColumnFilters([filter], parameterIndex + values.length + payload.values.length)
    const duplicate = duplicateSql ? duplicateColumnFilters([filter], duplicateSql) : ''
    const parts = [payload.sql, audit.sql, duplicate]
      .filter(Boolean)
      .map(predicateFromSql)
    if (!parts.length) continue
    predicates.push(parts.length === 1 ? parts[0]! : `(${parts.join(' AND ')})`)
    values.push(...payload.values, ...audit.values)
  }
  if (!predicates.length) return { sql: '', values }
  return {
    sql: logic === 'or'
      ? `\n         AND (${predicates.join(' OR ')})`
      : predicates.map((predicate) => `\n         AND ${predicate}`).join(''),
    values,
  }
}
