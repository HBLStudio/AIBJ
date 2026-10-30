import { flushSync } from 'react-dom'
import { productionFieldById, type ProductionListRecord } from './productionWorkspaceTypes'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableEditing } from './useProductionTableEditing'

export function openProductionCell(cell: HTMLElement) {
  const trigger = cell.querySelector<HTMLButtonElement>('[data-production-edit-trigger]:not(:disabled),[data-production-readonly-trigger]:not(:disabled)')
  trigger?.click()
  return Boolean(trigger)
}

export function typeIntoProductionCell(row: string, field: string, value: string, rows: ProductionListRecord[], access: ProductionTableAccess, editing: ProductionTableEditing) {
  const record = rows.find((item) => item.id === row)
  const editor = record && productionCellEditor(field, record, access)
  if (!record || !editor || editor.kind === 'select') return false
  flushSync(() => editing.begin(row + ':' + field, field, productionFieldById.get(field)?.label ?? field, record, editor, value))
  return true
}
