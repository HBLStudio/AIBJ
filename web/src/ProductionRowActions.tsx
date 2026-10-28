import { workspaceListRowHeightClass } from './workspaceListDensity'
import { workspaceStickyFill } from './workspaceStickyColumns'
import { productionRowActionLabel } from './productionRowAction'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export const PRODUCTION_ACTION_COLUMN_WIDTH = 160

export function ProductionRowActions({ record, selected, rowHeight, onOpen }: { record: ProductionListRecord; selected: boolean; rowHeight: number; onOpen: () => void }) {
  const label = productionRowActionLabel(record)
  const recordLabel = record.businessId || record.id
  return <td data-production-actions className={'sticky right-0 z-[3] px-2 text-center align-middle shadow-[-1px_0_0_#dce5e6] ' + workspaceListRowHeightClass(rowHeight) + ' ' + workspaceStickyFill(selected ? 'selected' : 'default')}>
    <button type="button" aria-label={label + ' ' + recordLabel} onClick={(event) => { event.stopPropagation(); onOpen() }} onDoubleClick={(event) => event.stopPropagation()} className="inline-flex min-h-8 items-center justify-center rounded px-2 text-sm font-medium text-[#087f68] hover:bg-[#e8f5ef] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087f68]">{label}</button>
  </td>
}
