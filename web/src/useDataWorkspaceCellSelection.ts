import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { DataWorkspaceDisplayRow } from './dataWorkspaceGroup'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import {
  formatSelectionTsv,
  parseSelectionTsv,
  planSelectionPaste,
  selectionGrid,
  selectionIsGrid,
  selectionOrigin,
  selectionPasteMessage,
  type CellPoint,
  type CellRange,
} from './dataWorkspaceSelection'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import { clipboardImageFiles, isEditablePasteTarget } from './quoteProductImages'

type FilterField = Pick<ReferenceTableFilterField, 'label' | 'type'>

function isLaidOut(element: Element) {
  return element.getClientRects().length > 0
}

function blockingModal() {
  return [...document.querySelectorAll('[aria-modal="true"]')].some(isLaidOut)
}

function cellEditor(target: EventTarget | null) {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return null
  return target.getAttribute('aria-label')?.startsWith('编辑') ? target : null
}

function hasPartialEditorSelection(input: HTMLInputElement | HTMLTextAreaElement) {
  const start = input.selectionStart ?? 0
  const end = input.selectionEnd ?? 0
  return start !== end && !(start === 0 && end === input.value.length)
}

function cellFromPoint(x: number, y: number): CellPoint | null {
  const element = document.elementFromPoint(x, y)
  const cell = element instanceof Element ? element.closest('[data-workspace-cell]') : null
  if (!(cell instanceof HTMLElement)) return null
  const recordId = cell.dataset.recordId
  const column = cell.dataset.column
  if (!recordId || !column) return null
  return { recordId, column }
}

export function useDataWorkspaceCellSelection({
  category,
  columns,
  idField,
  groupingKey,
  displayRows,
  filterFields,
  busy,
  readOnly = false,
  scrollRef,
  editingRef,
  activateRef,
  commitRef,
  discardRef,
  onSavePaste,
  onError,
}: {
  category: string
  columns: string[]
  idField: string
  groupingKey: string
  displayRows: DataWorkspaceDisplayRow[]
  filterFields: FilterField[]
  busy: boolean
  readOnly?: boolean
  scrollRef: RefObject<HTMLDivElement | null>
  editingRef: RefObject<{ recordId: string; column: string; value: string } | null>
  activateRef: RefObject<(record: DataWorkspaceRow, column: string) => void>
  commitRef: RefObject<() => Promise<void>>
  discardRef: RefObject<() => void>
  onSavePaste: (updates: Array<{ id: string; fields: Record<string, string> }>) => Promise<{ ok: boolean; notice: string | null }>
  onError: (message: string) => void
}) {
  const [range, setRange] = useState<CellRange | null>(null)
  const rangeRef = useRef(range)
  const rowsRef = useRef(displayRows)
  const columnsRef = useRef(columns)
  const filtersRef = useRef(filterFields)
  const busyRef = useRef(busy)
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly
  const saveRef = useRef(onSavePaste)
  const errorRef = useRef(onError)
  rangeRef.current = range
  rowsRef.current = displayRows
  columnsRef.current = columns
  filtersRef.current = filterFields
  busyRef.current = busy
  saveRef.current = onSavePaste
  errorRef.current = onError

  useEffect(() => {
    setRange(null)
  }, [category, groupingKey])

  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (blockingModal()) return
      const editor = cellEditor(event.target)
      if (isEditablePasteTarget(event.target) && !editor) return
      if (editor && hasPartialEditorSelection(editor)) return
      const currentRange = rangeRef.current
      if (!currentRange) return
      let grid = selectionGrid(rowsRef.current, columnsRef.current, currentRange)
      const editing = editingRef.current
      if (
        editing
        && grid.length === 1
        && grid[0]?.length === 1
        && currentRange.anchor.recordId === editing.recordId
        && currentRange.anchor.column === editing.column
        && currentRange.focus.recordId === editing.recordId
        && currentRange.focus.column === editing.column
      ) {
        grid = [[editing.value]]
      }
      if (!grid.length) return
      event.preventDefault()
      event.clipboardData?.setData('text/plain', formatSelectionTsv(grid))
    }
    const onPaste = (event: ClipboardEvent) => {
      if (busyRef.current || readOnlyRef.current || blockingModal()) return
      const text = event.clipboardData?.getData('text/plain') ?? ''
      const images = clipboardImageFiles(event.clipboardData)
      if (images.length) return
      const grid = parseSelectionTsv(text)
      if (!grid.length) return
      const editor = cellEditor(event.target)
      if (isEditablePasteTarget(event.target) && !editor) return
      if (editor && !selectionIsGrid(grid)) return
      const currentRange = rangeRef.current
      if (!currentRange) return
      const plan = planSelectionPaste(
        rowsRef.current,
        columnsRef.current,
        currentRange,
        grid,
        category,
        idField,
        filtersRef.current,
      )
      if (!plan) return
      event.preventDefault()
      if (editor) discardRef.current()
      const origin = selectionOrigin(rowsRef.current, columnsRef.current, currentRange)
      void (async () => {
        let notice: string | null = null
        if (plan.updates.length) {
          const result = await saveRef.current(plan.updates)
          if (!result.ok) return
          notice = result.notice
        }
        const message = [selectionPasteMessage(plan), notice].filter(Boolean).join('')
        if (message) errorRef.current(message)
        if (origin && plan.focus) setRange({ anchor: origin, focus: plan.focus })
        scrollRef.current?.focus({ preventScroll: true })
      })()
    }
    window.addEventListener('copy', onCopy)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('copy', onCopy)
      window.removeEventListener('paste', onPaste)
    }
  }, [category, discardRef, editingRef, idField, scrollRef])

  const dragCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => dragCleanupRef.current?.(), [])

  const onCellPointerDown = (record: DataWorkspaceRow, column: string, event: ReactPointerEvent<HTMLElement>) => {
    if (busyRef.current || event.button !== 0) return
    if (editingRef.current?.recordId === record.id && editingRef.current.column === column) return
    event.preventDefault()
    const anchor: CellPoint = { recordId: record.id, column }
    let moved = false
    let focus = anchor
    const eventClient = { x: event.clientX, y: event.clientY }
    const scroll = () => {
      const node = scrollRef.current
      if (!node) return
      const rect = node.getBoundingClientRect()
      if (eventClient.y > rect.bottom - 32) node.scrollTop += 24
      else if (eventClient.y < rect.top + 32) node.scrollTop -= 24
      if (eventClient.x > rect.right - 32) node.scrollLeft += 24
      else if (eventClient.x < rect.left + 32) node.scrollLeft -= 24
    }
    const endDrag = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      document.body.style.userSelect = ''
      if (dragCleanupRef.current === endDrag) dragCleanupRef.current = null
    }
    const onMove = (move: PointerEvent) => {
      eventClient.x = move.clientX
      eventClient.y = move.clientY
      scroll()
      const next = cellFromPoint(move.clientX, move.clientY)
      if (!next || (next.recordId === focus.recordId && next.column === focus.column)) return
      focus = next
      if (next.recordId !== anchor.recordId || next.column !== anchor.column) moved = true
      if (moved) setRange({ anchor, focus: next })
    }
    const onUp = (pointerEvent: PointerEvent) => {
      endDrag()
      if (pointerEvent.type === 'pointercancel') return
      if (!moved) {
        activateRef.current(record, column)
        return
      }
      const nextFocus = focus
      void (async () => {
        if (editingRef.current) await commitRef.current()
        if (editingRef.current) return
        setRange({ anchor, focus: nextFocus })
        scrollRef.current?.focus({ preventScroll: true })
      })()
    }
    dragCleanupRef.current?.()
    document.body.style.userSelect = 'none'
    dragCleanupRef.current = endDrag
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const selectCell = (recordId: string, column: string) => {
    const point = { recordId, column }
    setRange({ anchor: point, focus: point })
  }

  return { range, selectCell, onCellPointerDown }
}
