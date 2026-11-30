import type { Dispatch, SetStateAction } from 'react'
import { History } from 'lucide-react'
import { DataWorkspaceDuplicateControl } from './DataWorkspaceDuplicateControl'
import { DataWorkspaceGroupControl } from './DataWorkspaceGroupControl'
import type { DataWorkspaceChangeLogFilter } from './DataWorkspaceChangeLogPanel'
import { sanitizeDataWorkspaceDuplicateKeyFields } from '../../shared/data-workspace-duplicate'
import { orderedDataWorkspaceColumns, reorderDataWorkspaceColumn, type DataWorkspaceViewState } from './dataWorkspaceViewStore'
import { WorkspaceFieldControls, type WorkspaceField } from './WorkspaceListControls'

export function DataWorkspaceControls({ category, allColumns, viewState, setViewState, changeLogCollapsed, changeLog, setChangeLog, toggleChangeLog, fieldControls, orderedColumns, visibleFieldIds }: {
  category: string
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
}) {
  return <>
            <DataWorkspaceDuplicateControl
              category={category}
              columns={allColumns}
              selected={viewState.duplicateKeyFields}
              onChange={(duplicateKeyFields) => setViewState((current) => ({
                ...current,
                duplicateKeyFields: sanitizeDataWorkspaceDuplicateKeyFields(duplicateKeyFields, allColumns),
              }))}
            />
            <DataWorkspaceGroupControl
              category={category}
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
              className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm ${changeLogCollapsed ? 'border-border bg-surface text-text hover:border-border-strong hover:bg-brand-surface hover:text-brand' : 'border-border-strong bg-brand-surface font-semibold text-brand'}`}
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
  </>
}
