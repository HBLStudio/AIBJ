import { createPortal } from 'react-dom'
import { referenceColumnFilterType } from '../../shared/reference-field-types'
import { applyReferenceColumnFilter } from './quote-detail-model'
import { ColumnFilterMenu } from './ReferencePickerModal'
import { columnFilterMenuStyle } from './WorkspaceListControls'
import type { DataWorkspaceTableProps } from './DataWorkspaceTable.types'
import type { ReferenceColumnFilter } from './quote-detail-model'

type DataWorkspaceTableFilterProps = {
  filterFields: DataWorkspaceTableProps['filterFields']
  columnFilters: ReferenceColumnFilter[]
  sortField: string
  onColumnFiltersChange: (filters: ReferenceColumnFilter[]) => void
  onSort: (field: string, direction: 'asc' | 'desc' | null) => void
  open: { column: string; rect: DOMRect } | null
  onClose: () => void
}

export function DataWorkspaceTableFilter({ open, filterFields, columnFilters, sortField, onColumnFiltersChange, onSort, onClose }: DataWorkspaceTableFilterProps) {
  if (!open) return null
  const meta = filterFields.find((item) => item.label === open.column)
  return createPortal(
    <div data-reference-filter-menu>
      <ColumnFilterMenu
        field={open.column}
        filterField={meta ?? { label: open.column, type: referenceColumnFilterType(open.column), options: [] }}
        selectedFilter={columnFilters.find((item) => item.field === open.column)}
        sortField={sortField}
        style={columnFilterMenuStyle(open.rect)}
        onFilter={(filter) => onColumnFiltersChange(applyReferenceColumnFilter(columnFilters, open.column, filter))}
        onSort={(direction) => onSort(direction ? open.column : '', direction)}
        onClose={onClose}
      />
    </div>, document.body,
  )
}
