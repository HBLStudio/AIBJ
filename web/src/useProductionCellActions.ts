import { useMemo, useRef } from 'react'
import type { ProductionTableEditing } from './useProductionTableEditing'
import type { ProductionTableFill } from './useProductionTableFill'
import type { useProductionCellSelection } from './productionCellSelection'

type Selection = ReturnType<typeof useProductionCellSelection>

/** Memoized cells keep stable handlers; invocation always uses the latest state. */
export function useProductionCellActions(editing: ProductionTableEditing, fill: ProductionTableFill, selection: Selection, selectComment: (id: string, preserveCollapsed?: boolean) => void) {
  const latest = useRef({ editing, fill, selection, selectComment })
  latest.current = { editing, fill, selection, selectComment }
  return useMemo(() => ({
    editing: {
      begin: (...args: Parameters<ProductionTableEditing['begin']>) => latest.current.editing.begin(...args),
      change: (...args: Parameters<ProductionTableEditing['change']>) => latest.current.editing.change(...args),
      finish: (...args: Parameters<ProductionTableEditing['finish']>) => latest.current.editing.finish(...args),
      cancel: (...args: Parameters<ProductionTableEditing['cancel']>) => latest.current.editing.cancel(...args),
    },
    attachments: {
      stage: (...args: Parameters<ProductionTableEditing['attachments']['stage']>) => latest.current.editing.attachments.stage(...args),
      toggleClear: (...args: Parameters<ProductionTableEditing['attachments']['toggleClear']>) => latest.current.editing.attachments.toggleClear(...args),
      remove: (...args: Parameters<ProductionTableEditing['attachments']['remove']>) => latest.current.editing.attachments.remove(...args),
      toggleRemoval: (...args: Parameters<ProductionTableEditing['attachments']['toggleRemoval']>) => latest.current.editing.attachments.toggleRemoval(...args),
    },
    fill: {
      start: (...args: Parameters<ProductionTableFill['start']>) => latest.current.fill.start(...args),
      fillNext: (...args: Parameters<ProductionTableFill['fillNext']>) => latest.current.fill.fillNext(...args),
    },
    pointerDown: (...args: Parameters<Selection['onCellPointerDown']>) => latest.current.selection.onCellPointerDown(...args),
    pointerEnter: (...args: Parameters<Selection['onCellPointerEnter']>) => latest.current.selection.onCellPointerEnter(...args),
    clear: (row: string, field: string) => latest.current.selection.clearing.clearCell({ row, field }),
    comment: (id: string) => latest.current.selectComment(id, true),
  }), [])
}

export type ProductionCellActions = ReturnType<typeof useProductionCellActions>
