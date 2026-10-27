import type { ReferenceColumnFilter } from './quote-detail-model'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import type { DataWorkspaceImagePlanOk } from './dataWorkspaceImages'

export type CellEdit = { recordId: string; column: string; value: string }
export type DataWorkspaceTableProps = {
  readOnly?: boolean
  category: string
  columns: string[]
  idField: string
  records: DataWorkspaceRow[]
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  total: number
  filterFields: ReferenceTableFilterField[]
  columnFilters: ReferenceColumnFilter[]
  groupFields?: readonly string[]
  sortField: string
  sortDirection: 'asc' | 'desc'
  savingRecordIds: ReadonlySet<string>
  filling?: boolean
  onColumnFiltersChange: (filters: ReferenceColumnFilter[]) => void
  onSort: (field: string, direction: 'asc' | 'desc' | null) => void
  onLoadMore: () => void
  onSaveCell: (record: DataWorkspaceRow, column: string, value: string) => Promise<DataWorkspaceRow | null>
  onSaveFill: (records: DataWorkspaceRow[], column: string, value: string) => Promise<void>
  onSavePaste: (updates: Array<{ id: string; fields: Record<string, string> }>) => Promise<{ ok: boolean; notice: string | null }>
  onSaveImages: (record: DataWorkspaceRow, column: string, plan: DataWorkspaceImagePlanOk) => Promise<DataWorkspaceRow | null>
  onError: (message: string) => void
  onDelete: (record: DataWorkspaceRow) => void
  onViewHistory: (record: DataWorkspaceRow) => void
}
