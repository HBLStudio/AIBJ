import { useEffect, useRef } from 'react'
import { ArrowDown, ArrowUp, GripVertical, ListOrdered, RotateCcw } from 'lucide-react'
import type { GridColumn, GridField } from './productionOrderGridModel'
import { UiButton } from './UiButton'

export function ProductionGridFieldOrderControl({ open, disabled, onOpenChange }: {
  open: boolean
  disabled: boolean
  onOpenChange: (open: boolean) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onOpenChange(false)
        trigger.current?.focus()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, onOpenChange])

  return <button ref={trigger} type="button" aria-expanded={open} aria-controls="production-grid-field-order" aria-label="字段顺序" title="调整字段顺序" disabled={disabled}
    onClick={() => onOpenChange(!open)}
    className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 ${open ? 'border-[#8fbcb0] bg-[#edf6ef] text-[#1f5f46]' : 'border-border bg-white text-[#52645c] hover:border-[#8fbcb0] hover:text-brand'}`}>
    <ListOrdered size={16} />{open ? '返回表格' : '字段顺序'}
  </button>
}

export function ProductionGridFieldOrderPanel({ columns, disabled, onMove, onReset, onClose }: {
  columns: GridColumn[]
  disabled: boolean
  onMove: (source: GridField, target: GridField, after: boolean) => void
  onReset: () => void
  onClose: () => void
}) {
  const dragged = useRef<GridField | null>(null)
  const movable = columns.filter((column) => column.key !== 'sku')
  const moveBy = (index: number, direction: -1 | 1) => {
    const target = movable[index + direction]
    const source = movable[index]
    if (source && target) onMove(source.key, target.key, direction > 0)
  }

  return <section id="production-grid-field-order" role="region" aria-label="字段顺序配置" className="flex min-h-64 max-h-[50vh] flex-col overflow-hidden rounded-md border border-border bg-[#fbfcfc]">
    <header className="flex shrink-0 items-center justify-between border-b border-border px-3 py-2">
      <div><h3 className="text-sm font-semibold text-[#1f3038]">字段顺序</h3><p className="mt-0.5 text-xs text-muted">拖动排序，或使用上移 / 下移</p></div>
      <span className="text-xs text-muted">SKU 固定在左侧</span>
    </header>
    <ul className="grid min-h-0 flex-1 grid-cols-1 content-start gap-x-4 overflow-y-auto p-2 sm:grid-cols-2">
      {movable.map((column, index) => <li key={column.key}
        onDragOver={(event) => { if (dragged.current && dragged.current !== column.key) event.preventDefault() }}
        onDrop={(event) => { event.preventDefault(); if (dragged.current && dragged.current !== column.key) onMove(dragged.current, column.key, event.clientY > event.currentTarget.getBoundingClientRect().top + event.currentTarget.getBoundingClientRect().height / 2); dragged.current = null }}
        className="flex min-h-10 items-center gap-1 border-b border-[#e9eeee] px-1">
        <button type="button" draggable={!disabled} disabled={disabled} aria-label={`调整${column.label}顺序`} title="拖动；可用上下方向键移动"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault()
            moveBy(index, event.key === 'ArrowUp' ? -1 : 1)
          }}
          onDragStart={(event) => { dragged.current = column.key; event.dataTransfer.effectAllowed = 'move' }}
          onDragEnd={() => { dragged.current = null }}
          className="grid size-8 shrink-0 cursor-grab place-items-center rounded text-[#83918f] hover:bg-[#eaf5f1] hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand active:cursor-grabbing disabled:opacity-50"><GripVertical size={16} /></button>
        <span className="min-w-0 flex-1 truncate text-sm text-[#40525b]">{column.label}</span>
        <button type="button" aria-label={`上移${column.label}`} title="上移" disabled={disabled || index === 0} onClick={() => moveBy(index, -1)} className="grid size-8 place-items-center rounded text-[#607078] hover:bg-[#eaf5f1] hover:text-brand disabled:opacity-30"><ArrowUp size={15} /></button>
        <button type="button" aria-label={`下移${column.label}`} title="下移" disabled={disabled || index === movable.length - 1} onClick={() => moveBy(index, 1)} className="grid size-8 place-items-center rounded text-[#607078] hover:bg-[#eaf5f1] hover:text-brand disabled:opacity-30"><ArrowDown size={15} /></button>
      </li>)}
    </ul>
    <footer className="flex shrink-0 items-center justify-between border-t border-border px-3 py-2">
      <button type="button" disabled={disabled} onClick={onReset} className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-sm text-brand hover:bg-[#eef8f5] disabled:opacity-50"><RotateCcw size={14} />恢复默认</button>
      <UiButton variant="primary" onClick={onClose}>完成</UiButton>
    </footer>
  </section>
}
