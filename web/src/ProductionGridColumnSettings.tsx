import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, Columns3, GripVertical, RotateCcw, X } from 'lucide-react'
import type { ProductionCreationRole } from '../../shared/production-creation-role'
import { creationGridDisplayColumns, gridColumnId, type GridDisplayColumn } from './productionOrderGridModel'
import { UiButton } from './UiButton'

export function ProductionGridColumnSettings({ role, order, disabled, onChange, displayColumns, defaultColumns }: {
  displayColumns?: GridDisplayColumn[]; defaultColumns?: GridDisplayColumn[]
  role: ProductionCreationRole; order: string[]; disabled: boolean; onChange: (order: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [dragged, setDragged] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const titleId = useId()
  const columns = displayColumns ?? creationGridDisplayColumns(role, order)
  const move = (source: string, target: string) => {
    if (disabled || source === target) return
    const ids = columns.map(gridColumnId)
    const from = ids.indexOf(source as typeof ids[number])
    const to = ids.indexOf(target as typeof ids[number])
    if (from < 0 || to < 0) return
    ids.splice(from, 1); ids.splice(to, 0, source as typeof ids[number])
    onChange(ids)
  }
  useEffect(() => {
    if (!open) return
    const returnFocus = trigger.current
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => { returnFocus?.focus() }
  }, [open])
  return <>
    <button ref={trigger} type="button" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-white px-3 text-sm text-[#42645a] hover:bg-brand-surface disabled:opacity-50">
      <Columns3 size={15} />字段顺序
    </button>
    {open && createPortal(<div className="ui-overlay fixed inset-0 z-[70] grid place-items-center p-4"
      onPointerDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}
      onPaste={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false) }
        if (event.key !== 'Tab') return
        const buttons = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
        const first = buttons[0], last = buttons.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="ui-dialog flex max-h-[calc(100vh-32px)] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-white shadow-xl">
        <header className="flex items-center justify-between border-b border-border px-4 py-3">
          <h3 id={titleId} className="font-semibold text-ink-strong">字段顺序</h3>
          <button type="button" aria-label="关闭字段顺序" onClick={() => setOpen(false)} className="grid size-8 place-items-center rounded hover:bg-brand-surface"><X size={17} /></button>
        </header>
        <ol aria-label="字段排序列表" className="min-h-0 overflow-y-auto px-4 pb-3">
          {columns.map((column, index) => {
            const id = gridColumnId(column)
            return <li key={id} data-column-order-id={id} draggable={!disabled}
              onDragStart={(event) => { setDragged(id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id) }}
              onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move' }}
              onDragEnd={() => setDragged(null)}
              onDrop={(event) => { event.preventDefault(); if (dragged) move(dragged, id); setDragged(null) }}
              className={`flex items-center gap-2 border-b border-border py-1.5 text-sm ${dragged === id ? 'opacity-50' : ''}`}>
              <button type="button" aria-label={`移动${column.label}`} disabled={disabled}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  const target = columns[index + (event.key === 'ArrowUp' ? -1 : 1)]
                  if (target) move(id, gridColumnId(target))
                }} className="grid size-8 cursor-grab place-items-center rounded text-muted focus-visible:ring-2 focus-visible:ring-brand"><GripVertical size={16} /></button>
              <span className="min-w-0 flex-1">{column.label}</span>
              <button type="button" aria-label={`上移${column.label}`} disabled={disabled || index === 0} onClick={() => move(id, gridColumnId(columns[index - 1]!))}
                className="grid size-8 place-items-center rounded text-brand hover:bg-brand-surface disabled:opacity-30"><ArrowUp size={15} /></button>
              <button type="button" aria-label={`下移${column.label}`} disabled={disabled || index === columns.length - 1} onClick={() => move(id, gridColumnId(columns[index + 1]!))}
                className="grid size-8 place-items-center rounded text-brand hover:bg-brand-surface disabled:opacity-30"><ArrowDown size={15} /></button>
            </li>
          })}
        </ol>
        <footer className="flex justify-between border-t border-border px-4 py-3">
          <UiButton icon={RotateCcw} disabled={disabled} onClick={() => onChange((defaultColumns ?? creationGridDisplayColumns(role)).map(gridColumnId))}>恢复默认</UiButton>
          <UiButton variant="primary" onClick={() => setOpen(false)}>完成</UiButton>
        </footer>
      </section>
    </div>, document.body)}
  </>
}
