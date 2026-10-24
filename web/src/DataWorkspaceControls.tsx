import type { Dispatch, SetStateAction } from 'react'
import { History, Plus } from 'lucide-react'
import { DataWorkspaceDuplicateControl } from './DataWorkspaceDuplicateControl'
import { DataWorkspaceGroupControl } from './DataWorkspaceGroupControl'
import type { DataWorkspaceChangeLogFilter } from './DataWorkspaceChangeLogPanel'
import { sanitizeDataWorkspaceDuplicateKeyFields } from '../../shared/data-workspace-duplicate'
import { orderedDataWorkspaceColumns, reorderDataWorkspaceColumn, type DataWorkspaceViewState } from './dataWorkspaceViewStore'
import { WorkspaceFieldControls, type WorkspaceField } from './WorkspaceListControls'
import { UiButton } from './UiButton'

export function DataWorkspaceControls({ allColumns, viewState, setViewState, changeLogCollapsed, changeLog, setChangeLog, toggleChangeLog, fieldControls, orderedColumns, visibleFieldIds, onCreate, canCreate = true }: {
  canCreate?: boolean
  allColumns: string[]
  viewState: DataWorkspaceViewState
  setViewState: Dispatch<SetStateAction<DataWorkspaceViewState>>
  changeLogCollapsed: boolean
  changeLog: DataWorkspaceChangeLogFilter
  setChangeLog: Dispatch<SetStateAction<DataWorkspaceChangeLogFilter>>
  toggleChangeLog: (collapsed: boolean) => void
  fieldControls: WorkspaceField[]
  orderedColumns: string[]
  visibleFieldIds: string[]
  onCreate: () => void
}) {
  return <>
            <DataWorkspaceDuplicateControl
              columns={allColumns}
              selected={viewState.duplicateKeyFields}
              onChange={(duplicateKeyFields) => setViewState((current) => ({
                ...current,
                duplicateKeyFields: sanitizeDataWorkspaceDuplicateKeyFields(duplicateKeyFields, allColumns),
              }))}
            />
            <DataWorkspaceGroupControl
              columns={allColumns}
              groupField={viewState.groupField}
              lockedFields={viewState.duplicateKeyFields}
              onChange={(groupField) => setViewState((current) => ({ ...current, groupField }))}
            />
            <button
              type="button"
              aria-pressed={!changeLogCollapsed}
              onClick={() => {
                if (changeLogCollapsed) {
                  setChangeLog({})
                  toggleChangeLog(false)
                } else if (changeLog.recordId) {
                  setChangeLog({})
                } else {
                  toggleChangeLog(true)
                }
              }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm ${changeLogCollapsed ? 'border-[#dce5e6] bg-white text-[#52645c] hover:border-[#8fbcb0] hover:text-[#087f68]' : 'border-[#8fbcb0] bg-[#edf6ef] font-semibold text-[#1f5f46]'}`}
            >
              <History size={15} />修改日志
            </button>
            <WorkspaceFieldControls
              fields={fieldControls}
              columnOrder={orderedColumns}
              visibleFieldIds={visibleFieldIds}
              onToggle={(column) => {
                setViewState((current) => ({
                  ...current,
                  hiddenColumns: current.hiddenColumns.includes(column)
                    ? current.hiddenColumns.filter((item) => item !== column)
                    : [...current.hiddenColumns, column],
                }))
              }}
              onReorder={(source, target, after) => {
                setViewState((current) => ({
                  ...current,
                  columnOrder: reorderDataWorkspaceColumn(
                    orderedDataWorkspaceColumns(allColumns, current.columnOrder),
                    source,
                    target,
                    after,
                  ),
                }))
              }}
              onReset={() => setViewState((current) => ({ ...current, hiddenColumns: [], columnOrder: allColumns }))}
            />
            <UiButton type="button" onClick={onCreate} disabled={!canCreate} variant="primary" size="md">
              <Plus size={15} />新增
            </UiButton>

  </>
}
