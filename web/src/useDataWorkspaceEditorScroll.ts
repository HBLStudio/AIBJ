import { useLayoutEffect, useRef, type RefObject } from 'react'

type ScrollPosition = { left: number; top: number }

export function useDataWorkspaceEditorScroll({ editingKey, scrollRef, inputRef, onScrollEdit }: {
  editingKey: string
  scrollRef: RefObject<HTMLDivElement | null>
  inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  onScrollEdit: () => void
}) {
  const openedAt = useRef<ScrollPosition | null>(null)

  useLayoutEffect(() => {
    if (editingKey && inputRef.current) {
      inputRef.current.focus({ preventScroll: true })
      inputRef.current.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    }
    const node = scrollRef.current
    openedAt.current = editingKey && node ? { left: node.scrollLeft, top: node.scrollTop } : null
  }, [editingKey, scrollRef, inputRef])

  return () => {
    const node = scrollRef.current, position = openedAt.current
    if (!editingKey || !node || !position) return
    // A queued scroll from revealing the cell must not close its new editor.
    if (node.scrollLeft === position.left && node.scrollTop === position.top) return
    onScrollEdit()
  }
}
