import { createPortal } from 'react-dom'
import { referenceColumnFilterType } from '../../shared/reference-field-types'
import { applyReferenceColumnFilter } from './quote-detail-model'
import { ColumnFilterMenu } from './ReferencePickerModal'
import { columnFilterMenuStyle } from './WorkspaceListControls'
import type { DataWorkspaceTableProps } from './DataWorkspaceTable.types'

export function DataWorkspaceTableFilter({ open, filterFields, columnFilters, sortField, onColumnFiltersChange, onSort, onClose }: Pick<DataWorkspaceTableProps, 'filterFields' | 'columnFilters' | 'sortField' | 'onColumnFiltersChange' | 'onSort'> & {
  open: { column: string; rect: DOMRect } | null
  onClose: () => void
}) {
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
