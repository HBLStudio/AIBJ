import { loadPeopleOptions } from './list-people-options.js'
import { parseJsonArray } from '../../shared/json.js'

export type ColumnFilterType = 'select' | 'text' | 'date' | 'number' | 'image' | 'dualSelect'
export type ColumnDateOperator = 'equals' | 'before' | 'after' | 'onOrBefore' | 'onOrAfter' | 'between'
export type ColumnNumberOperator = 'equals' | 'notEquals' | 'greaterThan' | 'greaterOrEqual' | 'lessThan' | 'lessOrEqual' | 'between'
export type ColumnTextOperator = 'equals' | 'notEquals' | 'contains' | 'notContains'
export type ColumnFilterLogic = 'and' | 'or'
export type ParsedColumnFilter<Field extends string = string> = {
  field: Field
  values: string[]
  secondaryValues?: string[]
  empty?: 'empty' | 'not_empty'
  operator?: ColumnDateOperator | ColumnNumberOperator | ColumnTextOperator
}
export type ColumnFilterExpression = { expression: string; type: ColumnFilterType; secondaryExpression?: string; options?: readonly string[]; optionRoles?: readonly string[]; selectFilterSql?: (valuesSql: string) => string; alwaysNonEmpty?: boolean }

export const MAX_LIST_FILTER_CHARS = 8_000
export const MAX_LIST_FILTER_VALUE_LENGTH = 240
export const MAX_LIST_COLUMN_FILTER_VALUES = 100
const MAX_COLUMN_FILTER_OPTION_QUERIES = 3

const numberColumnOperators = new Set<ColumnNumberOperator>(['equals', 'notEquals', 'greaterThan', 'greaterOrEqual', 'lessThan', 'lessOrEqual', 'between'])
const columnOperators = new Set([
  'equals', 'notEquals', 'before', 'after', 'onOrBefore', 'onOrAfter',
  'greaterThan', 'greaterOrEqual', 'lessThan', 'lessOrEqual', 'between', 'contains', 'notContains',
])
const dateColumnOperators = new Set(['equals', 'before', 'after', 'onOrBefore', 'onOrAfter', 'between'])
const textColumnOperators = new Set<ColumnTextOperator>(['equals', 'notEquals', 'contains', 'notContains'])

export function isIsoDateValue(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())
}

export function parseListJsonArray(value: string | undefined, maximum: number) {
  if (!value) return []
  return parseJsonArray(value, { maxItems: maximum, maxChars: MAX_LIST_FILTER_CHARS })
}

export function parseSearchTerms(value: string | undefined) {
  return (value ?? '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)
}

export function parsePositiveInt(value: string | undefined, fallback: number, max: number) {
  const parsed = Number.parseInt(value ?? '', 10)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(1, parsed)) : fallback
}

export function fieldTypesFromExpressions<T extends Record<string, ColumnFilterExpression>>(expressions: T) {
  return Object.fromEntries(Object.entries(expressions).map(([field, spec]) => [field, spec.type])) as { [K in keyof T]: T[K]['type'] }
}

export function buildStatusWheres(baseConditions: string[], statusColumn: string, status: string | null, addValue: (value: string) => string) {
  return {
    listWhere: [...baseConditions, ...(status ? [`${statusColumn} = ${addValue(status)}`] : [])].join(' AND '),
    summaryWhere: baseConditions.join(' AND '),
  }
}

export function parseColumnFilters<Field extends string>(
  value: string | undefined,
  fieldTypes: Record<Field, ColumnFilterType>,
): ParsedColumnFilter<Field>[] | null {
  const rawFilters = parseListJsonArray(value, 12)
  if (!rawFilters) return null
  const filters: ParsedColumnFilter<Field>[] = []
  for (const raw of rawFilters) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const item = raw as Record<string, unknown>
    if (typeof item.field !== 'string' || !(item.field in fieldTypes)) return null
    if (!Array.isArray(item.values) || item.values.length > MAX_LIST_COLUMN_FILTER_VALUES || !item.values.every((entry) => typeof entry === 'string' && entry.length <= MAX_LIST_FILTER_VALUE_LENGTH)) return null
    if (item.empty !== undefined && item.empty !== 'empty' && item.empty !== 'not_empty') return null
    if (item.operator !== undefined && !columnOperators.has(item.operator as string)) return null
    const empty = item.empty as ParsedColumnFilter['empty']
    const field = item.field as Field
    const type = fieldTypes[field]
    const trimmedValues = item.values.map((entry) => entry.trim()).filter(Boolean)
    // Date/number `between` may repeat the same bound (one calendar day or an exact amount).
    const values = type === 'date' || type === 'number' ? trimmedValues : [...new Set(trimmedValues)]
    const operator = item.operator as ColumnDateOperator | ColumnNumberOperator | ColumnTextOperator | undefined
    if (type === 'dualSelect') {
      if (item.secondaryValues !== undefined && (!Array.isArray(item.secondaryValues) || item.secondaryValues.length > MAX_LIST_COLUMN_FILTER_VALUES || !item.secondaryValues.every((entry) => typeof entry === 'string' && entry.length <= MAX_LIST_FILTER_VALUE_LENGTH))) return null
      const secondaryValues = [...new Set(((item.secondaryValues as string[] | undefined) ?? []).map((entry) => entry.trim()).filter(Boolean))]
      if (empty) {
        if (values.length || secondaryValues.length || operator) return null
        filters.push({ field, values: [], empty })
        continue
      }
      if (!values.length && !secondaryValues.length) return null
      if (operator && !textColumnOperators.has(operator as ColumnTextOperator)) return null
      filters.push({
        field,
        values,
        ...(secondaryValues.length ? { secondaryValues } : {}),
        ...(operator ? { operator: operator as ColumnTextOperator } : {}),
      })
      continue
    }
    if (item.secondaryValues !== undefined) return null
    if (!values.length && !empty) return null
    if (type === 'date') {
      if (empty) {
        if (values.length || operator) return null
        filters.push({ field, values: [], empty })
        continue
      }
      const dateCount = operator === 'between' ? 2 : 1
      if (values.length !== dateCount || !values.every(isIsoDateValue) || (operator === 'between' && values[0]! > values[1]!) || (operator && !dateColumnOperators.has(operator))) return null
    } else if (type === 'number') {
      if (empty) {
        if (values.length || operator) return null
        filters.push({ field, values: [], empty })
        continue
      }
      const numberCount = operator === 'between' ? 2 : 1
      if ((operator && !numberColumnOperators.has(operator as ColumnNumberOperator)) || values.length !== numberCount || !values.every((entry) => entry !== '' && Number.isFinite(Number(entry))) || (operator === 'between' && Number(values[0]) > Number(values[1]))) return null
      filters.push({ field, values, ...(operator ? { operator } : {}) })
      continue
    } else if (type === 'image') {
      if (!empty || values.length || operator) return null
      filters.push({ field, values: [], empty })
      continue
    } else if (type === 'select' || type === 'text') {
      if (empty) {
        if (values.length || operator) return null
        filters.push({ field, values: [], empty })
        continue
      }
      if (operator && !textColumnOperators.has(operator as ColumnTextOperator)) return null
      filters.push({ field, values, ...(operator ? { operator: operator as ColumnTextOperator } : {}) })
      continue
    } else if (operator) return null
    filters.push({ field, values, ...(empty ? { empty } : {}), ...(operator ? { operator } : {}) })
  }
  return filters
}

export function parseColumnFilterLogic(value: string | undefined): ColumnFilterLogic {
  return value === 'or' ? 'or' : 'and'
}

function selectMatchSql(
  expression: string,
  values: string[],
  mode: 'equals' | 'contains',
  addValue: (value: string | string[]) => string,
) {
  if (mode === 'equals') return `${expression} = ANY(${addValue(values)}::text[])`
  const patterns = values.map((value) => `%${value}%`)
  if (patterns.length === 1) return `${expression} ILIKE ${addValue(patterns[0]!)}`
  return `${expression} ILIKE ANY(${addValue(patterns)}::text[])`
}

export function columnFilterSqlConditions(
  filters: ParsedColumnFilter[],
  expressions: Record<string, ColumnFilterExpression>,
  addValue: (value: string | string[]) => string,
) {
  return filters.map((filter) => {
    const field = expressions[filter.field]
    const nonEmpty = field.alwaysNonEmpty ? 'TRUE' : field.type === 'date' || field.type === 'number' ? `${field.expression} IS NOT NULL` : `NULLIF(BTRIM(${field.expression}), '') IS NOT NULL`
    if (field.type === 'dualSelect') {
      const secondaryNonEmpty = field.secondaryExpression ? `NULLIF(BTRIM(${field.secondaryExpression}), '') IS NOT NULL` : 'FALSE'
      if (filter.empty === 'empty') return `NOT (${nonEmpty} OR ${secondaryNonEmpty})`
      if (filter.empty === 'not_empty') return `(${nonEmpty} OR ${secondaryNonEmpty})`
      const operator = filter.operator ?? 'equals'
      const mode = operator === 'contains' || operator === 'notContains' ? 'contains' : 'equals'
      const parts: string[] = []
      if (filter.values.length) parts.push(selectMatchSql(field.expression, filter.values, mode, addValue))
      if (filter.secondaryValues?.length && field.secondaryExpression) parts.push(selectMatchSql(field.secondaryExpression, filter.secondaryValues, mode, addValue))
      const matchSql = parts.join(' AND ')
      return operator === 'notEquals' || operator === 'notContains' ? `NOT (${matchSql})` : matchSql
    }
    if (filter.empty === 'empty') return `NOT (${nonEmpty})`
    if (filter.empty === 'not_empty') return nonEmpty
    if (field.type === 'select') {
      const operator = filter.operator ?? 'equals'
      if (operator === 'equals' && field.alwaysNonEmpty && field.options?.length && filter.values.length === field.options.length && field.options.every((option) => filter.values.includes(option))) return 'TRUE'
      if (operator === 'equals' && field.selectFilterSql) return field.selectFilterSql(addValue(filter.values))
      const matchSql = selectMatchSql(field.expression, filter.values, operator === 'contains' || operator === 'notContains' ? 'contains' : 'equals', addValue)
      return operator === 'notEquals' || operator === 'notContains' ? `NOT (${matchSql})` : matchSql
    }
    if (field.type === 'date') {
      const operator = filter.operator ?? 'equals'
      if (operator === 'between') return `${field.expression}::date BETWEEN ${addValue(filter.values[0]!)}::date AND ${addValue(filter.values[1]!)}::date`
      const comparison = operator === 'before' ? '<' : operator === 'after' ? '>' : operator === 'onOrBefore' ? '<=' : operator === 'onOrAfter' ? '>=' : '='
      return `${field.expression}::date ${comparison} ${addValue(filter.values[0]!)}::date`
    }
    if (field.type === 'number') {
      const operator = filter.operator ?? 'equals'
      if (operator === 'between') return `${field.expression} BETWEEN ${addValue(filter.values[0]!)}::numeric AND ${addValue(filter.values[1]!)}::numeric`
      const comparison = operator === 'notEquals' ? '<>' : operator === 'greaterThan' ? '>' : operator === 'greaterOrEqual' ? '>=' : operator === 'lessThan' ? '<' : operator === 'lessOrEqual' ? '<=' : '='
      return `${field.expression} ${comparison} ${addValue(filter.values[0]!)}::numeric`
    }
    const operator = filter.operator ?? 'contains'
    if (operator === 'equals' && filter.values.length === 1) return `${field.expression} ILIKE ${addValue(filter.values[0]!)}`
    if (operator === 'notEquals' && filter.values.length === 1) return `NOT (${field.expression} ILIKE ${addValue(filter.values[0]!)})`
    if (operator === 'equals') return `${field.expression} ILIKE ANY(${addValue(filter.values)}::text[])`
    if (operator === 'notEquals') return `NOT (${field.expression} ILIKE ANY(${addValue(filter.values)}::text[]))`
    const patterns = filter.values.map((value) => `%${value}%`)
    if (patterns.length === 1) {
      const patternSql = `${field.expression} ILIKE ${addValue(patterns[0]!)}`
      return operator === 'notContains' ? `NOT (${patternSql})` : patternSql
    }
    const patternSql = `${field.expression} ILIKE ANY(${addValue(patterns)}::text[])`
    return operator === 'notContains' ? `NOT (${patternSql})` : patternSql
  })
}

export function joinColumnFilterSqlConditions(
  filters: ParsedColumnFilter[],
  expressions: Record<string, ColumnFilterExpression>,
  addValue: (value: string | string[]) => string,
  logic: ColumnFilterLogic = 'and',
) {
  const conditions = columnFilterSqlConditions(filters, expressions, addValue)
  if (conditions.length <= 1 || logic === 'and') return conditions
  return [`(${conditions.join(' OR ')})`]
}

export type ParsedColumnSortRule<Field extends string = string> = {
  field: Field
  direction: 'asc' | 'desc'
}

export function parseColumnSortRules<Field extends string>(
  rawSortRules: string | undefined,
  legacySortField: string | undefined,
  legacySortDirection: string | undefined,
  expressions: Record<Field, string>,
  maximum = 3,
): ParsedColumnSortRule<Field>[] | null {
  const rawRules = rawSortRules === undefined ? [] : parseListJsonArray(rawSortRules, maximum)
  if (!rawRules) return null
  if (rawSortRules === undefined && legacySortField) {
    if (!(legacySortField in expressions)) return null
    return [{ field: legacySortField as Field, direction: legacySortDirection === 'asc' ? 'asc' : 'desc' }]
  }
  const rules: ParsedColumnSortRule<Field>[] = []
  const usedFields = new Set<string>()
  for (const raw of rawRules) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const item = raw as Record<string, unknown>
    if (typeof item.field !== 'string' || !(item.field in expressions) || usedFields.has(item.field)) return null
    if (item.direction !== undefined && item.direction !== 'asc' && item.direction !== 'desc') return null
    usedFields.add(item.field)
    rules.push({ field: item.field as Field, direction: item.direction === 'asc' ? 'asc' : 'desc' })
  }
  return rules
}

export async function loadSelectColumnFilterFields(
  pool: { query: <T extends Record<string, unknown>>(sql: string, values: unknown[]) => Promise<{ rows: T[] }> },
  input: {
    fromSql: string
    expressions: Record<string, ColumnFilterExpression>
    columnFilters: ParsedColumnFilter[]
    baseConditions: string[]
    baseValues: Array<string | number | string[]>
    columnFilterLogic?: ColumnFilterLogic
    extraConditions?: string[]
    fromSqlFor?: (predicate: string) => string
  },
) {
  const entries = Object.entries(input.expressions)
  const peopleFields = entries.filter(([, field]) => field.type === 'select' && !field.options?.length && field.optionRoles)
  // One request-local read, never a cross-user or stale role cache.
  let people: ReturnType<typeof loadPeopleOptions> | null = null
  const results: Array<{ field: string; type: ColumnFilterType; options: string[] }> = new Array(entries.length)
  let nextIndex = 0

  const loadNext = async () => {
    while (nextIndex < entries.length) {
      const index = nextIndex++
      const [fieldName, field] = entries[index]!
      if (peopleFields.length > 1 && peopleFields.some(([name]) => name === fieldName)) {
        people ??= loadPeopleOptions(pool, peopleFields)
        results[index] = { field: fieldName, type: field.type, options: (await people).get(fieldName) ?? [] }
      } else results[index] = await loadColumnFilterFieldOptions(pool, input, fieldName, field)
    }
  }

  await Promise.all(Array.from(
    { length: Math.min(MAX_COLUMN_FILTER_OPTION_QUERIES, entries.length) },
    () => loadNext(),
  ))
  return results
}

async function loadColumnFilterFieldOptions(
  pool: { query: <T extends Record<string, unknown>>(sql: string, values: unknown[]) => Promise<{ rows: T[] }> },
  input: {
    fromSql: string
    expressions: Record<string, ColumnFilterExpression>
    columnFilters: ParsedColumnFilter[]
    baseConditions: string[]
    baseValues: Array<string | number | string[]>
    columnFilterLogic?: ColumnFilterLogic
    extraConditions?: string[]
    fromSqlFor?: (predicate: string) => string
  },
  fieldName: string,
  field: ColumnFilterExpression,
) {
    if (field.type !== 'select') return { field: fieldName, type: field.type, options: [] as string[] }
    if (field.options?.length) return { field: fieldName, type: field.type, options: [...field.options] }
    if (field.optionRoles) {
      const result = await pool.query<{ value: string }>(
        `SELECT DISTINCT BTRIM(u.name) AS value
           FROM users u
           JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
           JOIN roles r ON r.id = ra.role_id AND r.code = ANY($1::text[])
          WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL
            AND NULLIF(BTRIM(u.name), '') IS NOT NULL
          ORDER BY value`,
        [field.optionRoles],
      )
      return { field: fieldName, type: field.type, options: result.rows.map((row) => row.value) }
    }
    const filterIndex = input.columnFilters.findIndex((filter) => filter.field === fieldName)
    const priorFilters = filterIndex < 0 ? input.columnFilters : input.columnFilters.slice(0, filterIndex)
    const candidateConditions = [...input.baseConditions, ...(input.extraConditions ?? [])]
    const candidateValues: Array<string | number | string[]> = [...input.baseValues]
    const addCandidateValue = (value: string | string[]) => {
      candidateValues.push(value)
      return `$${candidateValues.length}`
    }
    candidateConditions.push(...joinColumnFilterSqlConditions(priorFilters, input.expressions, addCandidateValue, input.columnFilterLogic))
    const predicate = [field.expression, ...candidateConditions].join('\n')
    const fromSql = input.fromSqlFor ? input.fromSqlFor(predicate) : input.fromSql
    const result = await pool.query<{ value: string }>(
      `SELECT DISTINCT ${field.expression} AS value
         FROM ${fromSql}
        WHERE ${candidateConditions.join(' AND ')} AND NULLIF(BTRIM(${field.expression}), '') IS NOT NULL
        ORDER BY value
        LIMIT 200`,
      candidateValues,
    )
    return { field: fieldName, type: field.type, options: result.rows.map((row) => row.value) }
}
