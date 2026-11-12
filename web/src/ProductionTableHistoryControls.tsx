import { Redo2, Undo2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { UiButton } from './UiButton'
import { useOperationNotify } from './OperationCenter'
import type { ProductionTableEditing } from './useProductionTableEditing'

export function ProductionTableHistoryControls({ editing, compact = false }: { editing: ProductionTableEditing; compact?: boolean }) {
  const notify = useOperationNotify()
  const root = useRef<HTMLDivElement>(null)
  const busy = editing.batchSaving || editing.saving > 0
  const perform = (redo: boolean) => {
    if (redo ? editing.redo() : editing.undo()) {
      notify('success', redo ? '已重做' : '已撤销', '修改仍需点击保存后提交。', 1800)
      requestAnimationFrame(() => root.current?.focus({ preventScroll: true }))
    }
  }
  const performRef = useRef(perform)
  performRef.current = perform
  useEffect(() => {
    const container = root.current?.closest<HTMLElement>('.production-comment-list-space')
    if (!container) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || !['z', 'y'].includes(event.key.toLowerCase())) return
      const target = event.target
      const pageTarget = target === document.body || target === document.documentElement
      if (!(target instanceof Node) || (!container.contains(target) && !pageTarget)) return
      if (pageTarget && document.querySelector('[aria-modal="true"]')) return
      // Grid history restores focus to the active cell for the next edit/delete.
      if (target instanceof HTMLElement && target.closest('[data-production-field]')) return
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="combobox"]')) return
      event.preventDefault()
      event.stopPropagation()
      performRef.current(event.shiftKey || event.key.toLowerCase() === 'y')
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])
  return <div ref={root} tabIndex={-1} className="flex shrink-0 items-center gap-1 outline-none" aria-label="未保存单元格操作历史" onKeyDown={(event) => {
    if (!(event.ctrlKey || event.metaKey) || !['z', 'y'].includes(event.key.toLowerCase())) return
    event.preventDefault(); event.stopPropagation()
    const redo = event.shiftKey || event.key.toLowerCase() === 'y'
    perform(redo)
  }}>
    <UiButton icon={Undo2} aria-label="撤销" className={compact ? 'w-8 px-0' : undefined} size="sm" disabled={busy || !editing.canUndo} title="撤销上一次未保存的单元格编辑或批量操作，包含图片粘贴（Ctrl+Z / ⌘Z）" onClick={() => perform(false)}>{!compact && '撤销'}</UiButton>
    <UiButton icon={Redo2} aria-label="重做" className={compact ? 'w-8 px-0' : undefined} size="sm" disabled={busy || !editing.canRedo} title="重做（Ctrl+Y / Ctrl+Shift+Z / ⌘⇧Z）；成功保存或列表内容变化后清空历史" onClick={() => perform(true)}>{!compact && '重做'}</UiButton>
  </div>
}
