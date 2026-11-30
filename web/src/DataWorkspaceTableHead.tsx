import { WorkspaceHeaderCell, WorkspaceTableHead } from './WorkspaceTableHead'
import { WorkspaceHeaderFilterButton, type WorkspaceHeaderFilterConfig } from './WorkspaceListControls'
import { referenceColumnDisplayLabel, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config'

export function DataWorkspaceTableHead({ category, columns, idField, renderHeaderFilter }: {
  category: string
  columns: string[]
  idField: string
  renderHeaderFilter?: (field: string) => WorkspaceHeaderFilterConfig | undefined
}) {
  return (
    <WorkspaceTableHead>
      {columns.map((column) => {
        const label = referenceColumnDisplayLabel(category, column)
        return <WorkspaceHeaderCell key={column} align="left" className={`sticky top-0 border-r border-border bg-surface-muted ${column === idField ? 'left-0 z-[4]' : 'z-[3]'}`}>
          <div className="inline-flex items-center gap-1.5">
            <span>{label}</span>
            {renderHeaderFilter?.(column) && <WorkspaceHeaderFilterButton field={column} {...renderHeaderFilter(column)!} />}
          </div>
        </WorkspaceHeaderCell>
      })}
      {category !== SUPPLIER_ROSTER_TABLE && <WorkspaceHeaderCell className="sticky top-0 z-[3] border-r border-border bg-surface-muted">同步</WorkspaceHeaderCell>}
      <WorkspaceHeaderCell className="sticky top-0 right-0 z-[4] bg-surface-muted">操作</WorkspaceHeaderCell>
    </WorkspaceTableHead>
  )
}
