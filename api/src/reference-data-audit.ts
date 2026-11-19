import type { Pool } from 'pg'
import { isReferenceAuditField } from '../../shared/reference-data-fields.js'
import { isDataWorkspaceDuplicateColumn } from '../../shared/reference-field-types.js'
import {
  isReferenceAuditPersonField,
  isReferenceAuditTimeField,
  isReferenceDateOperator,
  type ReferenceFilterFieldType,
} from '../../shared/reference-field-types.js'
import { type ReferenceColumnFilter } from './quote-reference-filters.js'
import { referenceColumnFilterSql, type ReferenceColumnFilterLogic } from './reference-column-filter-sql.js'
import { isReferenceTextOperator, referenceTextMatch } from './reference-text-filter.js'

type Queryable = Pick<Pool, 'query'>

export type ReferenceActor = { userId: string | null; unionId?: string | null; actingAsRole?: string | null }

export type ReferenceAuditRow = {
  created_at?: Date | string | null
  created_by_union_id?: string | null
  created_by_name?: string | null
  updated_at?: Date | string | null
  updated_by_union_id?: string | null
  updated_by_name?: string | null
}

const beijingFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  calendar: 'iso8601',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

export function formatReferenceAuditDateTime(value: Date | string | null | undefined) {
  if (value == null || value === '') return ''
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const parts = Object.fromEntries(beijingFormatter.formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}

export function applyReferenceAuditValues(
  values: Record<string, string>,
  row: ReferenceAuditRow,
  names?: Map<string, string>,
) {
  const createdBy = row.created_by_name
    ?? (row.created_by_union_id ? names?.get(row.created_by_union_id) : undefined)
    ?? ''
  const updatedBy = row.updated_by_name
    ?? (row.updated_by_union_id ? names?.get(row.updated_by_union_id) : undefined)
    ?? ''
  values['创建人'] = createdBy
  values['创建时间'] = formatReferenceAuditDateTime(row.created_at)
  values['最后修改人'] = updatedBy
  values['最后修改时间'] = formatReferenceAuditDateTime(row.updated_at)
}

export async function loadReferenceUserNames(client: Queryable, unionIds: Array<string | null | undefined>) {
  const ids = [...new Set(unionIds.filter((id): id is string => Boolean(id)))]
  if (!ids.length) return new Map<string, string>()
  const result = await client.query<{ feishu_union_id: string; name: string }>(
    `SELECT feishu_union_id, name FROM users WHERE feishu_union_id = ANY($1::text[])`,
    [ids],
  )
  return new Map(result.rows.map((row) => [row.feishu_union_id, row.name]))
}

export function referenceAuditSortExpression(sortField: string | null | undefined, sortDirection: string | null | undefined) {
  const field = sortField?.trim()
  if (!field || !isReferenceAuditField(field)) return null
  const direction = sortDirection === 'desc' ? 'DESC' : 'ASC'
  if (field === '创建时间') return `created_at ${direction} NULLS LAST`
  if (field === '最后修改时间') return `updated_at ${direction} NULLS LAST`
  if (field === '创建人') {
    return `(SELECT name FROM users WHERE feishu_union_id = created_by_union_id) ${direction} NULLS LAST`
  }
  return `(SELECT name FROM users WHERE feishu_union_id = updated_by_union_id) ${direction} NULLS LAST`
}

export function referenceAuditSortClause(sortField: string | null | undefined, sortDirection: string | null | undefined) {
  const expression = referenceAuditSortExpression(sortField, sortDirection)
  return expression ? `${expression}, business_id NULLS LAST, id` : null
}

function auditPersonSql(column: 'created_by_union_id' | 'updated_by_union_id') {
  return `(SELECT name FROM users WHERE feishu_union_id = ${column})`
}

export function referenceAuditColumnFilters(filters: ReferenceColumnFilter[] | undefined, startIndex: number) {
  const sql: string[] = []
  const values: unknown[] = []
  for (const filter of (filters ?? []).slice(0, 12)) {
    const label = filter.field?.trim()
    if (!label || !isReferenceAuditField(label)) continue
    const selected = (filter.values ?? []).map((value) => value.trim()).filter(Boolean).slice(0, 100)
    const emptyMode = filter.empty === 'empty' || filter.empty === 'not_empty' ? filter.empty : undefined
    if (!selected.length && !emptyMode) continue
    const personColumn = label === '创建人' ? 'created_by_union_id' : label === '最后修改人' ? 'updated_by_union_id' : null
    const timeColumn = label === '创建时间' ? 'created_at' : label === '最后修改时间' ? 'updated_at' : null
    if (emptyMode === 'empty') {
      sql.push(personColumn ? `\n         AND ${personColumn} IS NULL` : `\n         AND ${timeColumn} IS NULL`)
      continue
    }
    if (emptyMode === 'not_empty') {
      sql.push(personColumn ? `\n         AND ${personColumn} IS NOT NULL` : `\n         AND ${timeColumn} IS NOT NULL`)
      continue
    }
    const fieldIndex = startIndex + values.length
    if (personColumn) {
      const operator = isReferenceTextOperator(filter.operator) ? filter.operator : 'equals'
      const match = referenceTextMatch(`COALESCE(${auditPersonSql(personColumn)}, '')`, operator, selected, fieldIndex)
      sql.push(`\n         AND ${operator === 'notEquals' || operator === 'notContains' ? `NOT (${match.sql})` : match.sql}`)
      values.push(match.values)
      continue
    }
    if (!timeColumn) continue
    const operator = isReferenceDateOperator(filter.operator) ? filter.operator : 'equals'
    const timeExpr = `(${timeColumn} AT TIME ZONE 'Asia/Shanghai')::date`
    if (operator === 'between') {
      if (selected.length < 2) continue
      sql.push(`\n         AND ${timeExpr} BETWEEN $${fieldIndex}::date AND $${fieldIndex + 1}::date`)
      values.push(selected[0], selected[1])
      continue
    }
    const comparison = operator === 'before' ? '<' : operator === 'after' ? '>' : operator === 'onOrBefore' ? '<=' : operator === 'onOrAfter' ? '>=' : '='
    sql.push(`\n         AND ${timeExpr} ${comparison} $${fieldIndex}::date`)
    values.push(selected[0])
  }
  return { sql: sql.join(''), values }
}

function auditPersonUnionColumn(label: string): 'created_by_union_id' | 'updated_by_union_id' | null {
  if (label === '创建人') return 'created_by_union_id'
  if (label === '最后修改人') return 'updated_by_union_id'
  return null
}

export async function loadReferenceAuditFilterFields(
  pool: Queryable,
  category: string,
  columns: string[],
  filtersSql = '',
  filterValues: unknown[] = [],
  columnFilters: ReferenceColumnFilter[] = [],
  columnFilterLogic: ReferenceColumnFilterLogic = 'and',
): Promise<Array<{ label: string; type: ReferenceFilterFieldType; options: string[] }>> {
  const labels = columns.filter((label) => isReferenceAuditPersonField(label) || isReferenceAuditTimeField(label))
  if (!labels.length) return []
  return Promise.all(labels.map(async (label) => {
    if (isReferenceAuditTimeField(label)) return { label, type: 'date' as const, options: [] }
    const personColumn = auditPersonUnionColumn(label)
    if (!personColumn) return { label, type: 'select' as const, options: [] }
    const filterIndex = columnFilters.findIndex((filter) => filter.field === label)
    const priorFilters = filterIndex < 0 ? columnFilters : columnFilters.slice(0, filterIndex)
    // $2 occupies the field-key slot used by business option SQL, so shared filtersSql can start at $3.
    const columnFilter = referenceColumnFilterSql(category, null, priorFilters, 3 + filterValues.length, null, columnFilterLogic)
    const result = await pool.query<{ options: string[] | null }>(
      `SELECT array_agg(DISTINCT u.name ORDER BY u.name) FILTER (WHERE COALESCE(u.name, '') <> '') AS options
       FROM reference_records
       LEFT JOIN users u ON u.feishu_union_id = ${personColumn}
      WHERE category = $1 AND deleted_at IS NULL AND $2::text[] IS NOT NULL${filtersSql}${columnFilter.sql}`,
      [category, [], ...filterValues, ...columnFilter.values],
    )
    return { label, type: 'select' as const, options: result.rows[0]?.options ?? [] }
  }))
}

export function payloadColumnFilters(filters: ReferenceColumnFilter[] | undefined) {
  return (filters ?? []).filter((item) => !isReferenceAuditField(item.field) && !isDataWorkspaceDuplicateColumn(item.field))
}
