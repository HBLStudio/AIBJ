import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import type { WorkspaceField } from './workspaceListModel'
import type { DataWorkspaceViewState } from './dataWorkspaceViewStore'
import { isReferenceAuditPersonField, isReferenceAuditTimeField, referenceColumnFilterType } from '../../shared/reference-field-types'

export type DataTable = { category: string; total: number; pending: number; idField: string; permissions?: { canRead: boolean; canEdit: boolean; canManage: boolean } }
export type ListResponse = {
  category: string
  idField: string
  records: DataWorkspaceRow[]
  columns: string[]
  filterFields?: ReferenceTableFilterField[]
  page: number
  pageSize: number
  total: number
  hasMore?: boolean
}

const LIST_PAGE_SIZE = 200


export function dataWorkspaceField(column: string, filterFields: ReferenceTableFilterField[]): WorkspaceField {
  const detected = filterFields.find((item) => item.label === column)?.type
  const filterType = referenceColumnFilterType(column, detected)
  const type: WorkspaceField['type'] = filterType === 'image'
    ? 'image'
    : filterType === 'number'
      ? 'number'
      : isReferenceAuditPersonField(column)
        ? 'person'
        : isReferenceAuditTimeField(column)
          ? 'time'
          : 'text'
  return { id: column, label: column, type }
}

export function buildRecordsUrl(category: string, page: number, state: DataWorkspaceViewState) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(LIST_PAGE_SIZE) })
  if (state.search) params.set('search', state.search)
  if (state.columnFilters.length) params.set('columnFilters', JSON.stringify(state.columnFilters))
  if (state.sortField) {
    params.set('sortField', state.sortField)
    params.set('sortDirection', state.sortDirection)
  }
  if (state.groupField) params.set('groupField', state.groupField)
  if (state.syncStatus) params.set('syncStatus', state.syncStatus)
  if (state.duplicateKeyFields.length) params.set('duplicateKeyFields', JSON.stringify(state.duplicateKeyFields))
  return `/api/data/tables/${encodeURIComponent(category)}/records?${params}`
}

