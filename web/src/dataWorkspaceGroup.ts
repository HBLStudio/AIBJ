import { isDataWorkspaceDuplicateColumn, isReferenceImageField, formatReferenceFieldValue } from '../../shared/reference-field-types'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import { isDataWorkspaceFillable, MAX_DATA_WORKSPACE_FILL } from './dataWorkspaceFill'

const GROUP_KEY_SEPARATOR = '\u001f'

export type DataWorkspaceDisplayRow =
  | { kind: 'group'; key: string; parts: string[]; count: number }
  | { kind: 'record'; record: DataWorkspaceRow; recordIndex: number }

export function isDataWorkspaceGroupableColumn(column: string) {
  return Boolean(column) && !isReferenceImageField(column) && !isDataWorkspaceDuplicateColumn(column)
}

export function dataWorkspaceGroupValue(record: DataWorkspaceRow, field: string) {
  return formatReferenceFieldValue(field, record.values[field]).trim()
}

export function dataWorkspaceActiveGroupFields(groupField: string, duplicateKeyFields: readonly string[]) {
  if (duplicateKeyFields.length) return [...duplicateKeyFields]
  return groupField ? [groupField] : []
}

export function dataWorkspaceGroupControlLabel(fields: readonly string[]) {
  if (fields.length > 1) return `分组 · ${fields.length}列`
  if (fields.length === 1) return `分组 · ${fields[0]}`
  return '分组'
}

function groupFieldsOf(groupField: string | readonly string[]) {
  if (typeof groupField === 'string') return groupField ? [groupField] : []
  return groupField.filter((field) => Boolean(field))
}

export function dataWorkspaceGroupKey(record: DataWorkspaceRow, fields: readonly string[]) {
  return fields.map((field) => dataWorkspaceGroupValue(record, field)).join(GROUP_KEY_SEPARATOR)
}

export function dataWorkspaceGroupParts(key: string) {
  return key.split(GROUP_KEY_SEPARATOR)
}

export function dataWorkspaceGroupLabel(value: string) {
  if (!value.includes(GROUP_KEY_SEPARATOR)) return value || '空'
  return dataWorkspaceGroupParts(value).map((part) => part || '空').join(' / ')
}

export function dataWorkspaceDisplayRows(
  records: DataWorkspaceRow[],
  groupField: string | readonly string[],
  collapsedKeys: ReadonlySet<string> = new Set(),
): DataWorkspaceDisplayRow[] {
  const fields = groupFieldsOf(groupField)
  if (!fields.length) {
    return records.map((record, recordIndex) => ({ kind: 'record' as const, record, recordIndex }))
  }
  const buckets = new Map<string, { indexes: number[]; parts: string[] }>()
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!
    const key = dataWorkspaceGroupKey(record, fields)
    const bucket = buckets.get(key)
    if (bucket) bucket.indexes.push(index)
    else buckets.set(key, { indexes: [index], parts: fields.map((field) => dataWorkspaceGroupValue(record, field)) })
  }
  const rows: DataWorkspaceDisplayRow[] = []
  for (const [key, bucket] of buckets) {
    rows.push({ kind: 'group', key, parts: bucket.parts, count: bucket.indexes.length })
    if (collapsedKeys.has(key)) continue
    for (const recordIndex of bucket.indexes) {
      rows.push({ kind: 'record', record: records[recordIndex]!, recordIndex })
    }
  }
  return rows
}

export function dataWorkspaceGroupedFillTargets(
  rows: DataWorkspaceDisplayRow[],
  originIndex: number,
  targetIndex: number,
  column: string,
  category: string,
  idField: string,
  value: string,
) {
  if (originIndex < 0 || originIndex >= rows.length) return []
  const clampedTarget = Math.max(0, Math.min(rows.length - 1, targetIndex))
  const step = clampedTarget >= originIndex ? 1 : -1
  const targets: DataWorkspaceRow[] = []
  for (let index = originIndex + step; step > 0 ? index <= clampedTarget : index >= clampedTarget; index += step) {
    const row = rows[index]
    if (!row || row.kind !== 'record') continue
    if (!isDataWorkspaceFillable(row.record, category, column, idField)) continue
    if ((row.record.values[column] ?? '') === value) continue
    targets.push(row.record)
    if (targets.length >= MAX_DATA_WORKSPACE_FILL) break
  }
  return targets
}

export function dataWorkspaceGroupableColumns(columns: string[]) {
  return columns.filter(isDataWorkspaceGroupableColumn)
}

export function sanitizeDataWorkspaceGroupField(field: string, columns: string[]) {
  return field && dataWorkspaceGroupableColumns(columns).includes(field) ? field : ''
}
