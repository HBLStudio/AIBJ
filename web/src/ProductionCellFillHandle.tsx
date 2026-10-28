import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableFill } from './useProductionTableFill'

export function ProductionCellFillHandle({ fill, field, label, record, disabled }: { fill: ProductionTableFill; field: string; label: string; record: ProductionListRecord; disabled: boolean }) {
  return <button type="button" aria-label={'向下填充 ' + (record.businessId || record.sku || record.id) + ' ' + label} title="按住右下角向下拖动填充；Enter 填充下一行" disabled={disabled || fill.applying} onPointerDown={(event) => fill.start(event, field, record)} onClick={(event) => { event.preventDefault(); event.stopPropagation(); if (event.detail === 0) fill.fillNext(field, record) }} onDoubleClick={(event) => event.stopPropagation()} className="absolute bottom-0.5 right-0.5 z-20 size-3 touch-none cursor-crosshair rounded-[1px] border border-white bg-[#087f68] opacity-0 shadow-sm transition-opacity group-hover/fill:opacity-100 group-focus-within/fill:opacity-100 focus:opacity-100 focus:outline-2 focus:outline-offset-1 focus:outline-[#087f68] disabled:pointer-events-none disabled:opacity-0" />
}
