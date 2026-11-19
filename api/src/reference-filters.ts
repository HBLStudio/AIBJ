import { parseJsonArray } from '../../shared/json.js'
import { isIsoDateValue } from './list-column-filters.js'
import {
  isDataWorkspaceDuplicateColumn,
  isReferenceAuditTimeField,
  isReferenceDateField,
  isReferenceDateOperator,
  isReferenceImageField,
  isReferenceNumericField,
  isReferenceNumberOperator,
  type ReferenceColumnOperator,
} from '../../shared/reference-field-types.js'
import { isReferenceTextOperator, type ReferenceTextOperator } from './reference-text-filter.js'

export type ReferenceCascadeFilter = { field: string; value: string }
export type ReferenceColumnFilter = { field: string; values: string[]; empty?: 'empty' | 'not_empty'; operator?: ReferenceColumnOperator | ReferenceTextOperator }
export type ReferenceSortRule = { field: string; direction: 'asc' | 'desc' }

const MAX_FILTER_CHARS = 8_000
const MAX_FIELD_LENGTH = 100
const MAX_VALUE_LENGTH = 240
const MAX_FILTER_VALUES = 100

function stringValue(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return normalized && normalized.length <= maxLength ? normalized : null
}

export function parseReferenceCascadeFilters(value: string | undefined): ReferenceCascadeFilter[] | null {
  if (value === undefined) return []
  const parsed = parseJsonArray(value, { maxItems: 8, maxChars: MAX_FILTER_CHARS })
  if (!parsed) return null
  const filters: ReferenceCascadeFilter[] = []
  const usedFields = new Set<string>()
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const record = item as Record<string, unknown>
    const field = stringValue(record.field, MAX_FIELD_LENGTH)
    const filterValue = stringValue(record.value, MAX_VALUE_LENGTH)
    if (!field || !filterValue || usedFields.has(field)) return null
    usedFields.add(field)
    filters.push({ field, value: filterValue })
  }
  return filters
}

export function parseReferenceColumnFilters(value: string | undefined): ReferenceColumnFilter[] | null {
  if (value === undefined) return []
  const parsed = parseJsonArray(value, { maxItems: 12, maxChars: MAX_FILTER_CHARS })
  if (!parsed) return null
  const filters: ReferenceColumnFilter[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const record = item as Record<string, unknown>
    const field = stringValue(record.field, MAX_FIELD_LENGTH)
    if (!field || !Array.isArray(record.values) || record.values.length > MAX_FILTER_VALUES) return null
    if (!record.values.every((entry) => typeof entry === 'string')) return null
    const trimmedValues = record.values.map((entry) => stringValue(entry, MAX_VALUE_LENGTH)).filter((entry): entry is string => Boolean(entry))
    const empty = record.empty === 'empty' || record.empty === 'not_empty' ? record.empty : undefined
    if (record.empty !== undefined && !empty) return null
    const numberOperator = isReferenceNumberOperator(record.operator) ? record.operator : undefined
    const dateOperator = isReferenceDateOperator(record.operator) ? record.operator : undefined
    const textOperator = isReferenceTextOperator(record.operator) ? record.operator : undefined
    if (record.operator !== undefined && !numberOperator && !dateOperator && !textOperator) return null
    const dateField = isReferenceAuditTimeField(field) || isReferenceDateField(field)
    const values = dateField || isReferenceNumericField(field)
      ? trimmedValues
      : [...new Set(trimmedValues)]
    if (!values.length && !empty) return null
    if (isReferenceImageField(field) || isDataWorkspaceDuplicateColumn(field)) {
      if (!empty || values.length || record.operator !== undefined) return null
      filters.push({ field, values: [], empty })
      continue
    }
    if (dateField) {
      if (record.operator !== undefined && !dateOperator) return null
      if (empty) {
        if (values.length || record.operator !== undefined) return null
        filters.push({ field, values: [], empty })
        continue
      }
      const operator: ReferenceColumnOperator = dateOperator ?? 'equals'
      const dateCount = operator === 'between' ? 2 : 1
      if (numberOperator && !dateOperator) return null
      if (values.length !== dateCount || !values.every(isIsoDateValue) || (operator === 'between' && values[0]! > values[1]!)) return null
      filters.push({ field, values, operator })
      continue
    }
    if (isReferenceNumericField(field)) {
      if (record.operator !== undefined && !numberOperator) return null
      if (empty) {
        if (values.length || numberOperator) return null
        filters.push({ field, values: [], empty })
        continue
      }
      const resolvedNumberOperator = numberOperator ?? 'equals'
      const numberCount = resolvedNumberOperator === 'between' ? 2 : 1
      if (values.length !== numberCount || !values.every((value) => Number.isFinite(Number(value))) || (resolvedNumberOperator === 'between' && Number(values[0]) > Number(values[1]))) return null
      filters.push({ field, values, operator: resolvedNumberOperator })
      continue
    }
    if (record.operator !== undefined && !textOperator) return null
    if (empty && record.operator !== undefined) return null
    filters.push({ field, values, ...(empty ? { empty } : {}), ...(textOperator ? { operator: textOperator } : {}) })
  }
  return filters
}

export function parseReferenceSortRules(value: string | undefined): ReferenceSortRule[] | null {
  if (value === undefined) return []
  const parsed = parseJsonArray(value, { maxItems: 3, maxChars: MAX_FILTER_CHARS })
  if (!parsed) return null
  const rules: ReferenceSortRule[] = []
  const usedFields = new Set<string>()
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const record = item as Record<string, unknown>
    const field = stringValue(record.field, MAX_FIELD_LENGTH)
    if (!field || usedFields.has(field)) return null
    usedFields.add(field)
    rules.push({ field, direction: record.direction === 'asc' ? 'asc' : 'desc' })
  }
  return rules
}
