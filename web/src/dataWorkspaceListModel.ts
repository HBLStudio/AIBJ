import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import { activeWorkspaceSearchScope, type WorkspaceField } from './workspaceListModel'
import type { DataWorkspaceViewState } from './dataWorkspaceViewStore'
import { isReferenceAuditPersonField, isReferenceAuditTimeField, referenceColumnFilterType } from '../../shared/reference-field-types'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config'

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
  const appliedScope = activeWorkspaceSearchScope(state.search, state.searchScope)
  if (appliedScope && appliedScope !== 'all') params.set('searchScope', appliedScope)
  if (state.columnFilters.length) params.set('columnFilters', JSON.stringify(state.columnFilters))
  if (state.filterLogic === 'or' && state.columnFilters.length) params.set('columnFilterLogic', 'or')
  const sorts = state.sorts?.length
    ? state.sorts
    : state.sortField
      ? [{ field: state.sortField, direction: state.sortDirection }]
      : []
  if (sorts.length) {
    params.set('sortRules', JSON.stringify(sorts))
    params.set('sortField', sorts[0]!.field)
    params.set('sortDirection', sorts[0]!.direction)
  }
  if (state.groupField) params.set('groupField', state.groupField)
  if (state.syncStatus && category !== SUPPLIER_ROSTER_TABLE) params.set('syncStatus', state.syncStatus)
  if (state.duplicateKeyFields.length) params.set('duplicateKeyFields', JSON.stringify(state.duplicateKeyFields))
  return `/api/data/tables/${encodeURIComponent(category)}/records?${params}`
}

