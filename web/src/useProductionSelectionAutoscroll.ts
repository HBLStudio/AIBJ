import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'

export function productionSelectionScrollSpeed(point: number, start: number, end: number) {
  const edge = Math.min(32, (end - start) / 3)
  if (edge <= 0) return 0
  if (point < start + edge) return -Math.min(18, Math.ceil((start + edge - point) / 2))
  if (point > end - edge) return Math.min(18, Math.ceil((point - end + edge) / 2))
  return 0
}

export function useProductionSelectionAutoscroll(dragging: RefObject<boolean>, extend: (row: string, field: string) => void) {
  const latest = useRef(extend)
  latest.current = extend
  const start = useRef<{ table: HTMLTableElement; x: number; y: number } | null>(null)
  useEffect(() => {
    let frame = 0
    let point: { x: number; y: number } | null = null
    const stop = () => { cancelAnimationFrame(frame); frame = 0; point = null; start.current = null }
    const tick = () => {
      frame = 0
      const origin = start.current
      if (!origin || !dragging.current || !point || !origin.table.isConnected) { stop(); return }
      const scroller = origin.table.parentElement
      if (!scroller) return
      const rect = scroller.getBoundingClientRect()
      const frozen = Array.from(origin.table.tBodies[0]?.rows[0]?.cells ?? []).filter((cell) => getComputedStyle(cell).position === 'sticky' && getComputedStyle(cell).right === 'auto')
      const left = Math.max(rect.left, ...frozen.map((cell) => cell.getBoundingClientRect().right)) + 2
      const right = Math.min(rect.right, origin.table.querySelector('[data-production-actions]')?.getBoundingClientRect().left ?? rect.right, window.innerWidth) - 2
      const top = Math.max(rect.top, origin.table.tHead?.getBoundingClientRect().bottom ?? rect.top, 0) + 2
      const bottom = Math.min(rect.top + scroller.clientHeight, window.innerHeight) - 2
      if (right <= left || bottom <= top) return
      const dx = productionSelectionScrollSpeed(point.x, left, right)
      const dy = productionSelectionScrollSpeed(point.y, top, bottom)
      if (dx || dy) {
        const previousLeft = scroller.scrollLeft
        const previousTop = scroller.scrollTop
        scroller.scrollLeft += dx
        scroller.scrollTop += dy
        const x = Math.max(left, Math.min(right, point.x))
        const y = Math.max(top, Math.min(bottom, point.y))
        const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('td[data-production-field]')
        const row = cell?.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord
        if ((scroller.scrollLeft !== previousLeft || scroller.scrollTop !== previousTop) && cell && row && origin.table.contains(cell)) latest.current(row, cell.dataset.productionField!)
      }
      frame = requestAnimationFrame(tick)
    }
    const move = (event: PointerEvent) => {
      const origin = start.current
      if (!origin || !dragging.current) return
      if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 4) return
      point = { x: event.clientX, y: event.clientY }
      if (!frame) frame = requestAnimationFrame(tick)
    }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { dragging.current = false; stop() } }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
    window.addEventListener('keydown', key)
    return () => { stop(); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); window.removeEventListener('blur', stop); window.removeEventListener('keydown', key) }
  }, [dragging])
  return (event: ReactPointerEvent<HTMLElement>) => {
    const table = event.currentTarget.closest('table')
    if (table) start.current = { table, x: event.clientX, y: event.clientY }
  }
}
