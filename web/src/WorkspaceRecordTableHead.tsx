import type { ReactNode } from 'react'
import { Eye } from 'lucide-react'
import { WorkspaceColumnHeader, type WorkspaceHeaderFilterConfig } from './WorkspaceListControls'
import type { WorkspaceField } from './workspaceListModel'
import { WorkspaceHeaderCell, WorkspaceTableHead } from './WorkspaceTableHead'
import { workspaceStickyClass, workspaceStickyStyle, type workspaceFrozenColumnLefts } from './workspaceStickyColumns'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

export function WorkspaceRecordTableHead({ fields, checkbox, frozenColumns, showActions = false, renderColumnResize, actionsResizeHandle, actionsLabel, focusedField, onSelectColumn, renderFieldLabel, columnAlignment, fieldHeaderClassName, wrapFieldLabels = false, renderHeaderFilter }: {
  fields: WorkspaceField[]
  checkbox?: ReactNode
  frozenColumns?: ReturnType<typeof workspaceFrozenColumnLefts>
  showActions?: boolean
  renderColumnResize?: (field: WorkspaceField) => ReactNode
  actionsResizeHandle?: ReactNode
  actionsLabel?: ReactNode
  focusedField?: string
  onSelectColumn?: (field: string) => void
  renderFieldLabel?: (field: WorkspaceField) => ReactNode
  columnAlignment?: (field: WorkspaceField) => 'left' | 'center'
  fieldHeaderClassName?: (field: WorkspaceField) => string
  wrapFieldLabels?: boolean
  renderHeaderFilter?: (field: WorkspaceField) => WorkspaceHeaderFilterConfig | undefined
}) {
  const actionMenu = useWorkspaceActionMenu()
  const stickyClass = (id: string) => frozenColumns?.lefts.has(id)
    ? workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === id }) : undefined
  return (
    <WorkspaceTableHead>
      {checkbox !== undefined && <WorkspaceHeaderCell style={workspaceStickyStyle(frozenColumns?.lefts.get('__checkbox'))} className={stickyClass('__checkbox')}>{checkbox}</WorkspaceHeaderCell>}
      <WorkspaceHeaderCell style={workspaceStickyStyle(frozenColumns?.lefts.get('__index'))} className={stickyClass('__index')}>#</WorkspaceHeaderCell>
      {fields.map((field) => <WorkspaceColumnHeader key={field.id} field={field} align={columnAlignment?.(field)} fieldLabel={renderFieldLabel?.(field)} wrapLabel={wrapFieldLabels} onSelectColumn={onSelectColumn} headerFilter={renderHeaderFilter?.(field)} style={workspaceStickyStyle(frozenColumns?.lefts.get(field.id))} className={[stickyClass(field.id) ?? 'sticky top-0 z-[3] bg-surface-muted', field.id === focusedField && 'workspace-focused-column', fieldHeaderClassName?.(field)].filter(Boolean).join(' ')} resizeHandle={renderColumnResize?.(field)} />)}
      {showActions && !actionMenu && <WorkspaceHeaderCell aria-label="操作" className="sticky top-0 right-0 z-[5] bg-surface-muted shadow-[-1px_0_0_var(--color-border),-4px_0_10px_-4px_rgb(31_35_41/0.12)]">{actionsLabel ?? <span className="inline-flex items-center gap-1.5"><Eye size={14} aria-hidden="true" />操作</span>}{actionsResizeHandle}</WorkspaceHeaderCell>}
    </WorkspaceTableHead>
  )
}
