import { useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { dataWorkspaceRowIndexAt } from './dataWorkspaceFill'
import { dataWorkspaceGroupedFillTargets, type DataWorkspaceDisplayRow } from './dataWorkspaceGroup'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'

export type DataWorkspaceFillDrag = {
  originIndex: number
  originId: string
  column: string
  value: string
  targetIndex: number
}

export function useDataWorkspaceFillDrag({
  fill,
  setFill,
  fillRef,
  scrollRef,
  displayRowsRef,
  category,
  idField,
  onSaveCell,
  onSaveFill,
}: {
  fill: DataWorkspaceFillDrag | null
  setFill: Dispatch<SetStateAction<DataWorkspaceFillDrag | null>>
  fillRef: RefObject<DataWorkspaceFillDrag | null>
  scrollRef: RefObject<HTMLDivElement | null>
  displayRowsRef: RefObject<DataWorkspaceDisplayRow[]>
  category: string
  idField: string
  onSaveCell: (record: DataWorkspaceRow, column: string, value: string) => Promise<DataWorkspaceRow | null>
  onSaveFill: (records: DataWorkspaceRow[], column: string, value: string) => Promise<void>
}) {
  useEffect(() => {
    if (!fill) return
    const scroll = scrollRef.current
    const updateTarget = (clientY: number) => {
      const node = scrollRef.current
      if (!node) return
      const nextIndex = dataWorkspaceRowIndexAt(clientY, node.scrollTop, node.getBoundingClientRect().top, displayRowsRef.current.length)
      setFill((current) => current && current.targetIndex === nextIndex ? current : current ? { ...current, targetIndex: nextIndex } : current)
    }
    const onMove = (event: PointerEvent) => {
      if (!scroll) return
      const rect = scroll.getBoundingClientRect()
      if (event.clientY > rect.bottom - 48) scroll.scrollTop += 24
      else if (event.clientY < rect.top + 48) scroll.scrollTop -= 24
      updateTarget(event.clientY)
    }
    const onUp = () => {
      const current = fillRef.current
      setFill(null)
      document.body.style.userSelect = ''
      if (!current) return
      const originRow = displayRowsRef.current[current.originIndex]
      const origin = originRow?.kind === 'record' ? originRow.record : undefined
      const items = dataWorkspaceGroupedFillTargets(
        displayRowsRef.current,
        current.originIndex,
        current.targetIndex,
        current.column,
        category,
        idField,
        current.value,
      )
      if (origin && (origin.values[current.column] ?? '') !== current.value) {
        void (async () => {
          try {
            await onSaveCell(origin, current.column, current.value)
            if (items.length) await onSaveFill(items, current.column, current.value)
          } catch {
            // save hook already surfaces the error
          }
        })()
        return
      }
      if (items.length) void onSaveFill(items, current.column, current.value).catch(() => undefined)
    }
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [fill, category, idField, onSaveCell, onSaveFill, setFill, fillRef, scrollRef, displayRowsRef])
}
