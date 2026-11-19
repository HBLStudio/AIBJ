import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import type { DataWorkspaceImagePlanOk } from './dataWorkspaceImages'
import type { WorkspaceHeaderFilterConfig } from './WorkspaceListControls'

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
  renderHeaderFilter?: (field: string) => WorkspaceHeaderFilterConfig | undefined
  groupFields?: readonly string[]
  savingRecordIds: ReadonlySet<string>
  filling?: boolean
  onLoadMore: () => void
  onSaveCell: (record: DataWorkspaceRow, column: string, value: string) => Promise<DataWorkspaceRow | null>
  onSaveFill: (records: DataWorkspaceRow[], column: string, value: string) => Promise<void>
  onSavePaste: (updates: Array<{ id: string; fields: Record<string, string> }>) => Promise<{ ok: boolean; notice: string | null }>
  onSaveImages: (record: DataWorkspaceRow, column: string, plan: DataWorkspaceImagePlanOk) => Promise<DataWorkspaceRow | null>
  onError: (message: string) => void
  onDelete: (record: DataWorkspaceRow) => void
  onViewHistory: (record: DataWorkspaceRow) => void
}
