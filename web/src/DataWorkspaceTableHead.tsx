import type { ReferenceColumnFilter } from './quote-detail-model'
import { Filter } from 'lucide-react'
import { WorkspaceHeaderCell, WorkspaceTableHead } from './WorkspaceTableHead'
import { referenceColumnDisplayLabel } from '../../shared/reference-config'

export function DataWorkspaceTableHead({ category, columns, idField, columnFilters, sortField, sortDirection, onOpenFilter }: {
  category: string
  columns: string[]
  idField: string
  columnFilters: ReferenceColumnFilter[]
  sortField: string
  sortDirection: 'asc' | 'desc'
  onOpenFilter: (column: string, rect: DOMRect) => void
}) {
  return (
    <WorkspaceTableHead>
      {columns.map((column) => {
        const label = referenceColumnDisplayLabel(category, column)
        const active = columnFilters.some((item) => item.field === column) || sortField === column
        return <WorkspaceHeaderCell key={column} align="left" aria-sort={sortField === column ? (sortDirection === 'desc' ? 'descending' : 'ascending') : undefined} className={`sticky top-0 border-r border-border bg-surface-muted ${column === idField ? 'left-0 z-[4]' : 'z-[3]'}`}>
          <div className="inline-flex items-center gap-1.5">
            <span>{label}</span>
            <button type="button" aria-label={`筛选${label}`} title={`筛选${label}`} onClick={(event) => onOpenFilter(column, event.currentTarget.getBoundingClientRect())} className={`grid size-7 shrink-0 place-items-center rounded ${active ? 'bg-brand-surface text-brand' : 'text-muted hover:bg-brand-surface hover:text-brand'}`}><Filter size={13} /></button>
          </div>
        </WorkspaceHeaderCell>
      })}
      <WorkspaceHeaderCell className="sticky top-0 z-[3] border-r border-border bg-surface-muted">同步</WorkspaceHeaderCell>
      <WorkspaceHeaderCell className="sticky top-0 right-0 z-[4] bg-surface-muted">操作</WorkspaceHeaderCell>
    </WorkspaceTableHead>
  )
}
