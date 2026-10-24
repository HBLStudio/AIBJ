import { withDataWorkspaceDuplicateColumn } from '../../shared/data-workspace-duplicate'
import { EXCHANGE_RATE_CATEGORY, EXCHANGE_RATE_FIELDS } from '../../shared/exchange-rate-workspace'
import { canonicalReferenceColumnFor, keepReferenceWorkspaceImageColumn, referencePersonFieldNames, referenceSelectFieldNames } from '../../shared/reference-config'
import { isReferenceInternalField, isReferenceWritableField } from '../../shared/reference-data-fields'
import { isReferenceImageField, isReferenceNumericField, referenceColumnFilterType } from '../../shared/reference-field-types'
import { referenceCreateRequiredFields, referenceIdRuleFor } from '../../shared/reference-ids'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'

export const DRAFT_RECORD_ID = '__draft__'

export type DataWorkspaceCellKind = 'readonly' | 'text' | 'number' | 'select' | 'image' | 'person'

export type DataWorkspaceImage = { id?: string; label: string; name: string; url: string }

export type DataRecordDraft = {
  id?: string
  businessId: string
  sourceVersion?: number
  syncStatus?: string
  lastSyncError?: string | null
  values: Record<string, string>
  images: DataWorkspaceImage[]
}

export type DataWorkspaceRow = DataRecordDraft & {
  id: string
  feishuRecordId: string | null
  sourceVersion: number
  syncStatus: string
}

export function isDraftDataRecord(record: { id?: string }) {
  return !record.id || record.id === DRAFT_RECORD_ID
}

export function createDraftDataRecord(): DataWorkspaceRow {
  return {
    id: DRAFT_RECORD_ID,
    businessId: '',
    feishuRecordId: null,
    sourceVersion: 0,
    syncStatus: '',
    lastSyncError: null,
    values: {},
    images: [],
  }
}

export function syncStatusLabel(record: { syncStatus: string; lastSyncError?: string | null }) {
  if (record.syncStatus === 'local') return '已固定'
  if (record.lastSyncError) return '同步失败'
  if (record.syncStatus === 'pending') return '同步中'
  return ''
}

export function isDataWorkspaceCellWritable(
  category: string,
  column: string,
  idField: string,
  mode: 'create' | 'update',
) {
  if (category === EXCHANGE_RATE_CATEGORY) return isReferenceWritableField(column, category, mode)
  if (!column || column === idField) return false
  if (isReferenceImageField(column)) return true
  return isReferenceWritableField(column, category, mode)
}

export function isDataWorkspaceCellTabbable(
  category: string,
  column: string,
  idField: string,
  mode: 'create' | 'update',
) {
  return isDataWorkspaceCellWritable(category, column, idField, mode) && !isReferenceImageField(column)
}

export function dataWorkspaceCellKind(
  category: string,
  column: string,
  idField: string,
  mode: 'create' | 'update',
  filterFields: Array<Pick<ReferenceTableFilterField, 'label' | 'type'>> = [],
): DataWorkspaceCellKind {
  if (isReferenceImageField(column) && column !== idField) return 'image'
  if (!isDataWorkspaceCellWritable(category, column, idField, mode)) return 'readonly'
  if (referencePersonFieldNames(category).includes(column)) return 'person'
  if (referenceSelectFieldNames(category).includes(column)) return 'select'
  const detected = filterFields.find((item) => item.label === column)?.type
  const type = referenceColumnFilterType(column, detected)
  if (type === 'select') return 'select'
  if (type === 'number' || isReferenceNumericField(column)) return 'number'
  return 'text'
}

export function firstWritableDataColumn(
  category: string,
  columns: string[],
  idField: string,
  mode: 'create' | 'update',
) {
  return columns.find((column) => isDataWorkspaceCellTabbable(category, column, idField, mode)) ?? null
}

export function firstWritableDraftColumn(category: string, columns: string[], idField: string) {
  const required = referenceCreateRequiredFields(category).find((column) => (
    columns.includes(column) && isDataWorkspaceCellTabbable(category, column, idField, 'create')
  ))
  if (required) return required
  return firstWritableDataColumn(category, columns, idField, 'create')
}

export function dataWorkspaceSchemaColumns(category: string, columns: string[]) {
  const seen = new Set<string>()
  const result: string[] = []
  for (const column of columns) {
    if (!column || isReferenceInternalField(column)) continue
    const name = canonicalReferenceColumnFor(category, column) ?? column
    if (isReferenceInternalField(name) || seen.has(name)) continue
    if (!keepReferenceWorkspaceImageColumn(category, name)) continue
    seen.add(name)
    result.push(name)
  }
  return withDataWorkspaceDuplicateColumn(category, result)
}

export function dataWorkspaceCreateColumns(category: string, columns: string[], idField: string) {
  const writable = dataWorkspaceSchemaColumns(category, columns).filter((column) => isDataWorkspaceCellWritable(category, column, idField, 'create'))
  const required = referenceCreateRequiredFields(category).filter((column) => writable.includes(column))
  if (!required.length) return writable
  return [...required, ...writable.filter((column) => !required.includes(column))]
}

export function draftNeedsMaterial(category: string, values: Record<string, string>) {
  return Boolean(referenceIdRuleFor(category).withMaterial && !values['金属材质']?.trim())
}

export function draftMissingRequiredFields(category: string, values: Record<string, string>) {
  return referenceCreateRequiredFields(category).filter((column) => !values[column]?.trim())
}

export function isDraftReadyToPersist(category: string, values: Record<string, string>) {
  if (!Object.values(values).some((item) => item.trim())) return false
  return draftMissingRequiredFields(category, values).length === 0
}

export function isCreateReadyToPersist(
  category: string,
  values: Record<string, string>,
  hasImages = false,
) {
  if (draftMissingRequiredFields(category, values).length) return false
  if (category === EXCHANGE_RATE_CATEGORY) return EXCHANGE_RATE_FIELDS.some((field) => Boolean(values[field]?.trim()))
  if (hasImages) return true
  return Object.values(values).some((item) => item.trim())
}

export function adjacentWritableDataColumn(
  category: string,
  columns: string[],
  idField: string,
  current: string,
  mode: 'create' | 'update',
  step: 1 | -1,
) {
  const currentIndex = columns.indexOf(current)
  if (currentIndex < 0) return null
  for (let index = currentIndex + step; index >= 0 && index < columns.length; index += step) {
    const name = columns[index]
    if (name && isDataWorkspaceCellTabbable(category, name, idField, mode)) return name
  }
  return null
}

const DATA_WORKSPACE_HEADER_CHROME = 20 + 5 + 28
export const DATA_WORKSPACE_SYNC_COLUMN_WIDTH = 88
export const DATA_WORKSPACE_ACTION_COLUMN_WIDTH = 80

export function dataWorkspaceColumnWidth(column: string) {
  const labelWidth = [...column].reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 13 : 8), 0)
  const header = DATA_WORKSPACE_HEADER_CHROME + labelWidth
  if (isReferenceImageField(column)) return Math.max(header, 128)
  if (column.includes('名称')) return Math.max(header, 220)
  if (column.includes('规格')) return Math.max(header, 160)
  if (column === '创建时间' || column === '最后修改时间') return Math.max(header, 176)
  return Math.max(header, 112)
}

export function dataWorkspaceTableMinWidth(columns: string[]) {
  return columns.reduce((sum, column) => sum + dataWorkspaceColumnWidth(column), 0)
    + DATA_WORKSPACE_SYNC_COLUMN_WIDTH
    + DATA_WORKSPACE_ACTION_COLUMN_WIDTH
}
