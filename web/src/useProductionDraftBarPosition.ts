import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent, type CSSProperties } from 'react'

type Position = { x: number; y: number }
const margin = 12

export function useProductionDraftBarPosition(visible: boolean) {
  const element = useRef<HTMLElement>(null)
  const drag = useRef<{ pointerId: number; x: number; y: number; origin: Position } | null>(null)
  const [position, setPosition] = useState<Position | null>(null)
  const [dragging, setDragging] = useState(false)
  const constrain = useCallback((next: Position) => {
    const box = element.current?.getBoundingClientRect()
    return {
      x: Math.max(margin, Math.min(next.x, window.innerWidth - (box?.width ?? 0) - margin)),
      y: Math.max(margin, Math.min(next.y, window.innerHeight - (box?.height ?? 0) - margin)),
    }
  }, [])
  useLayoutEffect(() => {
    if (!visible || !element.current) return
    const resize = () => {
      setPosition((current) => {
        if (!current) return current
        const next = constrain(current)
        return current?.x === next.x && current.y === next.y ? current : next
      })
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(element.current)
    const workspace = element.current.closest('.production-comment-list-space')
    workspace?.querySelectorAll('.production-workbench-controls, [data-production-onboarding="status"]').forEach((node) => observer.observe(node))
    window.addEventListener('resize', resize)
    return () => { observer.disconnect(); window.removeEventListener('resize', resize); drag.current = null }
  }, [visible, constrain])

  const stop = (event: PointerEvent<HTMLElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  return {
    element,
    // Default placement participates in layout above the table. Only an explicit
    // user drag floats the toolbar, retaining the established movable controls.
    style: (position ? { position: 'fixed', left: position.x, top: position.y, width: 'min(980px, calc(100vw - 24px))', marginTop: 0 } : { position: 'relative' }) as CSSProperties,
    dragging,
    surface: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0 || !element.current) return
        const target = event.target instanceof Element ? event.target : null
        if (target?.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"]')) return
        event.preventDefault()
        event.stopPropagation()
        const box = element.current.getBoundingClientRect()
        drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, origin: { x: box.x, y: box.y } }
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const current = drag.current
        if (current?.pointerId !== event.pointerId) return
        setPosition(constrain({ x: current.origin.x + event.clientX - current.x, y: current.origin.y + event.clientY - current.y }))
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onLostPointerCapture: () => { drag.current = null; setDragging(false) },
    },
  }
}
