import { useCallback, useEffect, useRef } from 'react'
import {
  dataWorkspaceCellImages,
  planDataWorkspaceImageAdd,
  resolveDataWorkspaceImagePasteTarget,
  type DataWorkspaceImagePlanOk,
} from './dataWorkspaceImages'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import { clipboardImageFiles, isEditablePasteTarget } from './quoteProductImages'

export function useDataWorkspaceImagePaste({
  disabled,
  selected,
  records,
  onSave,
  onError,
}: {
  disabled: boolean
  selected: { recordId: string; column: string } | null
  records: DataWorkspaceRow[]
  onSave: (record: DataWorkspaceRow, column: string, plan: DataWorkspaceImagePlanOk) => void
  onError: (message: string) => void
}) {
  const hoveredRef = useRef<{ recordId: string; column: string } | null>(null)
  const selectedRef = useRef(selected)
  const recordsRef = useRef(records)
  const disabledRef = useRef(disabled)
  const onSaveRef = useRef(onSave)
  const onErrorRef = useRef(onError)
  selectedRef.current = selected
  recordsRef.current = records
  disabledRef.current = disabled
  onSaveRef.current = onSave
  onErrorRef.current = onError

  const setHovered = useCallback((recordId: string, column: string, active: boolean) => {
    if (active) {
      hoveredRef.current = { recordId, column }
      return
    }
    if (hoveredRef.current?.recordId === recordId && hoveredRef.current.column === column) {
      hoveredRef.current = null
    }
  }, [])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (disabledRef.current || isEditablePasteTarget(event.target)) return
      const files = clipboardImageFiles(event.clipboardData)
      if (!files.length) return
      const target = resolveDataWorkspaceImagePasteTarget(hoveredRef.current, selectedRef.current)
      if (!target) return
      const record = recordsRef.current.find((item) => item.id === target.recordId)
      if (!record) return
      event.preventDefault()
      const plan = planDataWorkspaceImageAdd(dataWorkspaceCellImages(record, target.column), files)
      if ('error' in plan) {
        onErrorRef.current(plan.error)
        return
      }
      onSaveRef.current(record, target.column, plan)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  return setHovered
}
