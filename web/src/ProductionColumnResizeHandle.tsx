import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { PRODUCTION_MAX_COLUMN_WIDTH, productionMinColumnWidth } from './productionColumnWidths'

function fitColumn(handle: HTMLElement, label: string, minWidth: number, maxWidth: number) {
  const header = handle.closest('th')
  const table = header?.closest('table')
  const context = document.createElement('canvas').getContext('2d')
  if (!header || !table || !context) return
  context.font = getComputedStyle(header).font
  let measured = context.measureText(label).width + 56
  for (const body of table.tBodies) {
    for (const row of body.rows) {
      const cell = row.cells[header.cellIndex]
      if (!cell || cell.colSpan !== 1) continue
      context.font = getComputedStyle(cell).font
      const text = cell.innerText.trim()
      if (cell.querySelector('img,video')) measured = Math.max(measured, 160)
      for (const line of text.split('\n')) measured = Math.max(measured, context.measureText(line).width + 36)
      if (measured >= maxWidth) return maxWidth
    }
  }
  return Math.min(maxWidth, Math.max(minWidth, Math.ceil(measured)))
}

export function ProductionColumnResizeHandle({ field, label, width, onChange, onReset, minWidth = productionMinColumnWidth(field), maxWidth = PRODUCTION_MAX_COLUMN_WIDTH }: {
  field: string; label: string; width: number; onChange: (field: string, width: number) => void; onReset: (field: string) => void
  minWidth?: number; maxWidth?: number
}) {
  const element = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; x: number; width: number; cursor: string; userSelect: string } | null>(null)
  const latest = useRef({ field, onChange })
  latest.current = { field, onChange }
  const preview = useRef<{ frame: number; width: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const fit = (handle: HTMLElement) => {
    const next = fitColumn(handle, label, minWidth, maxWidth)
    if (next !== undefined && next !== width) onChange(field, next)
  }
  const finish = useCallback((cancel = false) => {
    const current = drag.current
    if (!current) return
    const pending = preview.current
    if (pending) {
      cancelAnimationFrame(pending.frame)
      preview.current = null
      if (!cancel) latest.current.onChange(latest.current.field, pending.width)
    }
    drag.current = null
    document.body.style.cursor = current.cursor
    document.body.style.userSelect = current.userSelect
    if (cancel) latest.current.onChange(latest.current.field, current.width)
    if (element.current?.hasPointerCapture(current.pointerId)) element.current.releasePointerCapture(current.pointerId)
    setDragging(false)
  }, [])
  useEffect(() => {
    if (!dragging) return
    const cancel = () => finish(true)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() } }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', cancel)
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('blur', cancel) }
  }, [dragging, finish])
  useEffect(() => () => {
    if (preview.current) cancelAnimationFrame(preview.current.frame)
    if (!drag.current) return
    document.body.style.cursor = drag.current.cursor
    document.body.style.userSelect = drag.current.userSelect
    drag.current = null
  }, [])
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    event.stopPropagation()
    drag.current = { pointerId: event.pointerId, x: event.clientX, width, cursor: document.body.style.cursor, userSelect: document.body.style.userSelect }
    event.currentTarget.setPointerCapture(event.pointerId)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    setDragging(true)
  }
  return <div ref={element} role="separator" aria-label={'调整' + label + '列宽'} aria-orientation="vertical" aria-valuenow={width} aria-valuemin={minWidth} aria-valuemax={maxWidth} tabIndex={0}
    title={field === '__actions' ? '拖动调整列宽；双击恢复默认；方向键微调' : '拖动调整列宽；双击恢复默认；按住 Shift 双击或按回车适应可见内容；方向键微调'} data-column-resize={field}
    onPointerDown={start} onPointerMove={(event) => {
      const current = drag.current
      if (!current || current.pointerId !== event.pointerId) return
      const width = current.width + event.clientX - current.x
      if (preview.current) { preview.current.width = width; return }
      preview.current = { width, frame: requestAnimationFrame(() => {
        const next = preview.current
        preview.current = null
        if (next && drag.current) latest.current.onChange(latest.current.field, next.width)
      }) }
    }}
    onPointerUp={(event) => { if (drag.current?.pointerId === event.pointerId) finish() }} onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish(true)}
    onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => {
      event.preventDefault(); event.stopPropagation()
      if (event.shiftKey && field !== '__actions') fit(event.currentTarget)
      else onReset(field)
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter' && field !== '__actions') { event.preventDefault(); event.stopPropagation(); fit(event.currentTarget) }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); onChange(field, width + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 50 : 10)) }
    }}
    className={'group/resize absolute inset-y-0 right-0 z-20 flex w-2 cursor-col-resize touch-none items-center justify-end outline-none focus-visible:bg-brand-surface-hover ' + (dragging ? 'bg-brand-surface-hover' : 'hover:bg-brand-surface-hover')}>
    <span aria-hidden="true" className={'h-full w-px ' + (dragging ? 'bg-brand' : 'bg-border group-hover/resize:bg-brand group-focus-visible/resize:bg-brand')} />
  </div>
}
