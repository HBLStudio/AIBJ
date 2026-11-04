import type { KeyboardEvent } from 'react'
import { productionClipboardAnchor, productionClipboardCell } from './productionClipboardTarget'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableEditing } from './useProductionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { openProductionCell, typeIntoProductionCell } from './productionCellActivation'
import { revealProductionCell } from './productionCellViewport'

type Point = { row: string; field: string }
export function productionTableKeyDown(event: KeyboardEvent<HTMLElement>, rows: ProductionListRecord[], fields: string[], access: ProductionTableAccess, editing: ProductionTableEditing, select: (point: Point, extend: boolean) => void, notify: (title: string) => void, clearCells?: (point: Point) => void, fillDown?: (point: Point, table: HTMLElement) => void) {
  if (event.nativeEvent.isComposing || event.altKey || editing.batchSaving || editing.saving) return
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  if (target.closest('[data-production-readonly-viewer]')) return
  const table = event.currentTarget
  const cell = productionClipboardCell(table, target)
  const point = productionClipboardAnchor(cell)
  if (!cell || !point) return
  const sink = target.hasAttribute('data-production-input-sink')
  const input = !sink && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
  const portalSearch = input && !cell.contains(target)
  const command = event.ctrlKey || event.metaKey
  if (command && !event.shiftKey && event.key.toLowerCase() === 'd' && fillDown && !input && !target.closest('select,[role=combobox],[role=listbox],[contenteditable=true],button:not([data-production-edit-trigger])')) {
    event.preventDefault(); event.stopPropagation(); fillDown(point, table); return
  }
  if (command && !portalSearch && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
    event.preventDefault(); event.stopPropagation()
    const redo = event.shiftKey || event.key.toLowerCase() === 'y'
    if (redo ? editing.redo() : editing.undo()) { notify(redo ? '已重做' : '已撤销'); requestAnimationFrame(() => cell.focus({ preventScroll: true })) }
    return
  }
  if (command) return
  if (target instanceof HTMLInputElement && target.type === 'checkbox' && ['Enter', ' '].includes(event.key)) return
  if (clearCells && (event.key === 'Delete' || event.key === 'Backspace') && !input && !target.closest('button:not([data-production-edit-trigger]),a,select,[role=combobox],[role=listbox],[contenteditable=true]')) {
    event.preventDefault(); event.stopPropagation(); clearCells(point); return
  }
  if (target.closest('button,a,input[type="file"]') && !target.closest('[data-production-edit-trigger],[role="combobox"]')) return
  const row = rows.findIndex((record) => record.id === point.row)
  const col = fields.indexOf(point.field)
  if (row < 0 || col < 0) return
  const active = editing.active === point.row + ':' + point.field
  const dropdown = target.closest('[role="combobox"], [role="listbox"], .ui-menu')
  if (!active && !input && !dropdown && (event.key.length === 1 || event.key === 'Process' || event.nativeEvent.keyCode === 229)) {
    if (sink) return
    if (typeIntoProductionCell(point.row, point.field, event.key.length === 1 ? event.key : '', rows, access, editing)) {
      if (event.key.length === 1) event.preventDefault()
      event.stopPropagation()
    }
    return
  }
  let nextRow = row
  let nextCol = col
  const tab = event.key === 'Tab'
  const enter = event.key === 'Enter' && !dropdown && !(target instanceof HTMLTextAreaElement)
  const arrow = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)
  if (tab) {
    const step = event.shiftKey ? -1 : 1
    let index = row * fields.length + col + step
    while (index >= 0 && index < rows.length * fields.length) {
      nextRow = Math.floor(index / fields.length); nextCol = index % fields.length
      if (productionCellEditor(fields[nextCol]!, rows[nextRow]!, access)) break
      index += step
    }
    if (index < 0 || index >= rows.length * fields.length) { if (active) editing.finish(point.row + ':' + point.field); return }
  } else if (enter && active) {
    const step = event.shiftKey ? -1 : 1
    nextRow += step
    while (nextRow >= 0 && nextRow < rows.length && !productionCellEditor(fields[col]!, rows[nextRow]!, access)) nextRow += step
    if (nextRow < 0 || nextRow >= rows.length) { event.preventDefault(); event.stopPropagation(); editing.finish(point.row + ':' + point.field); requestAnimationFrame(() => cell.focus({ preventScroll: true })); return }
  }
  else if ((enter || event.key === 'F2') && !active) {
    event.preventDefault(); event.stopPropagation(); openProductionCell(cell)
    return
  } else if (arrow && !active && !input && !dropdown) {
    nextRow += event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    nextCol += event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  } else return
  event.preventDefault(); event.stopPropagation()
  if (active) editing.finish(point.row + ':' + point.field)
  nextRow = Math.max(0, Math.min(rows.length - 1, nextRow))
  nextCol = Math.max(0, Math.min(fields.length - 1, nextCol))
  const next = { row: rows[nextRow]!.id, field: fields[nextCol]! }
  const destination = Array.from(table.querySelectorAll<HTMLElement>('td[data-production-field]')).find((node) => node.dataset.productionField === next.field && node.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord === next.row)
  if (!destination) return
  select(next, arrow && event.shiftKey)
  destination.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  revealProductionCell(destination)
  destination.focus({ preventScroll: true })
  if (tab || enter && active) requestAnimationFrame(() => destination.querySelector<HTMLButtonElement>('[data-production-edit-trigger]:not(:disabled)')?.click())
}
