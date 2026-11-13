import type { MouseEvent, ReactNode } from 'react'
import { Eye } from 'lucide-react'
import { WorkspaceColumnHeader } from './WorkspaceListControls'
import type { WorkspaceColumnFilter, WorkspaceField, WorkspaceSort } from './workspaceListModel'
import { WorkspaceHeaderCell, WorkspaceTableHead } from './WorkspaceTableHead'
import { workspaceStickyClass, workspaceStickyStyle, type workspaceFrozenColumnLefts } from './workspaceStickyColumns'
import { workspaceStatusFilterActive } from './workspaceStatusColumn'

export function WorkspaceRecordTableHead({ fields, checkbox, filters, sort, onOpenFilter, frozenColumns, showActions = false, renderColumnResize, actionsResizeHandle, actionsLabel, focusedField, onSelectColumn, renderFieldLabel, columnAlignment, fieldHeaderClassName, wrapFieldLabels = false, combinedStatusField }: {
  fields: WorkspaceField[]
  checkbox?: ReactNode
  filters: WorkspaceColumnFilter[]
  sort: WorkspaceSort | null
  onOpenFilter: (event: MouseEvent<HTMLButtonElement>, field: string) => void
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
  combinedStatusField?: string
}) {
  const stickyClass = (id: string) => frozenColumns?.lefts.has(id)
    ? workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === id }) : undefined
  return (
    <WorkspaceTableHead>
      {checkbox !== undefined && <WorkspaceHeaderCell style={workspaceStickyStyle(frozenColumns?.lefts.get('__checkbox'))} className={stickyClass('__checkbox')}>{checkbox}</WorkspaceHeaderCell>}
      <WorkspaceHeaderCell style={workspaceStickyStyle(frozenColumns?.lefts.get('__index'))} className={stickyClass('__index')}>#</WorkspaceHeaderCell>
      {fields.map((field) => <WorkspaceColumnHeader key={field.id} field={field} align={columnAlignment?.(field)} fieldLabel={renderFieldLabel?.(field)} wrapLabel={wrapFieldLabels} active={field.id === combinedStatusField ? workspaceStatusFilterActive(filters, sort?.field ?? '', combinedStatusField) : filters.some((filter) => filter.field === field.id) || sort?.field === field.id} onOpenFilter={onOpenFilter} onSelectColumn={onSelectColumn} style={workspaceStickyStyle(frozenColumns?.lefts.get(field.id))} className={[stickyClass(field.id) ?? 'sticky top-0 z-[3] bg-surface-muted', field.id === focusedField && 'workspace-focused-column', fieldHeaderClassName?.(field)].filter(Boolean).join(' ')} resizeHandle={renderColumnResize?.(field)} />)}
      {showActions && <WorkspaceHeaderCell aria-label="操作" className="sticky top-0 right-0 z-[5] bg-surface-muted shadow-[-1px_0_0_#dce5e6]">{actionsLabel ?? <span className="inline-flex items-center gap-1.5"><Eye size={14} aria-hidden="true" />操作</span>}{actionsResizeHandle}</WorkspaceHeaderCell>}
    </WorkspaceTableHead>
  )
}
