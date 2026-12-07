import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { PRODUCTION_MIN_ROW_HEIGHT, PRODUCTION_MAX_ROW_HEIGHT, productionRowHeight } from '../../shared/production-row-height'

type Props = { rowLabel: string; height: number; disabled: boolean; onPreview: (height: number) => void; onCancel: () => void; onCommit: (height: number) => void }

export function ProductionRowHeightResizeHandle(props: Props) {
  const element = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const drag = useRef<{ pointerId: number; y: number; height: number; nextHeight: number; cursor: string; userSelect: string } | null>(null)
  const [dragging, setDragging] = useState(false)
  const previewFrame = useRef<number | null>(null)
  const finish = useCallback((cancel: boolean) => {
    const current = drag.current
    if (!current) return
    if (previewFrame.current !== null) cancelAnimationFrame(previewFrame.current)
    previewFrame.current = null
    drag.current = null
    document.body.style.cursor = current.cursor
    document.body.style.userSelect = current.userSelect
    if (element.current?.hasPointerCapture(current.pointerId)) element.current.releasePointerCapture(current.pointerId)
    setDragging(false)
    if (cancel || current.nextHeight === current.height) latest.current.onCancel()
    else latest.current.onCommit(current.nextHeight)
  }, [])
  useEffect(() => {
    if (!dragging) return
    const cancel = () => finish(true)
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() } }
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('blur', cancel) }
  }, [dragging, finish])
  useEffect(() => () => {
    if (previewFrame.current !== null) cancelAnimationFrame(previewFrame.current)
    const current = drag.current
    if (!current) return
    drag.current = null
    document.body.style.cursor = current.cursor
    document.body.style.userSelect = current.userSelect
    latest.current.onCancel()
  }, [])
  const start = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (props.disabled || event.button !== 0 || drag.current) return
    event.preventDefault()
    drag.current = { pointerId: event.pointerId, y: event.clientY, height: props.height, nextHeight: props.height, cursor: document.body.style.cursor, userSelect: document.body.style.userSelect }
    event.currentTarget.setPointerCapture(event.pointerId)
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
    setDragging(true)
  }
  return <div ref={element} role="separator" aria-label={'调整' + props.rowLabel + '行高'} aria-orientation="horizontal" aria-valuenow={props.height} aria-valuemin={PRODUCTION_MIN_ROW_HEIGHT} aria-valuemax={PRODUCTION_MAX_ROW_HEIGHT} aria-disabled={props.disabled} tabIndex={0} data-row-height-resize
    title={props.disabled ? '正在保存行高' : '拖动调整本行高度；上下方向键微调'}
    onPointerDown={start} onPointerMove={(event) => {
      const current = drag.current
      if (current?.pointerId !== event.pointerId) return
      current.nextHeight = productionRowHeight(current.height + event.clientY - current.y)
      if (previewFrame.current !== null) return
      previewFrame.current = requestAnimationFrame(() => {
        previewFrame.current = null
        if (drag.current) latest.current.onPreview(drag.current.nextHeight)
      })
    }}
    onPointerUp={(event) => { if (drag.current?.pointerId === event.pointerId) finish(false) }} onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish(true)}
    onClick={(event) => { event.preventDefault(); event.stopPropagation() }} onDoubleClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation()
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      if (props.disabled || drag.current) return
      const next = event.key === 'Home' ? PRODUCTION_MIN_ROW_HEIGHT : event.key === 'End' ? PRODUCTION_MAX_ROW_HEIGHT : productionRowHeight(props.height + (event.key === 'ArrowDown' ? 1 : -1) * (event.shiftKey ? 32 : 8))
      if (next !== props.height) props.onCommit(next)
    }}
    className={'group/row-height absolute inset-x-0 bottom-0 z-20 flex h-2 cursor-row-resize touch-none items-end outline-none focus-visible:bg-brand-surface-hover ' + (dragging ? 'bg-brand-surface-hover' : 'hover:bg-brand-surface-hover')}>
    <span aria-hidden="true" className={'h-px w-full ' + (dragging ? 'bg-brand' : 'bg-border group-hover/row-height:bg-brand group-focus-visible/row-height:bg-brand')} />
  </div>
}
