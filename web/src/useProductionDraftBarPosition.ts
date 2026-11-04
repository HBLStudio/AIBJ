import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

type Position = { x: number; y: number }
const margin = 12

export function useProductionDraftBarPosition(visible: boolean) {
  const element = useRef<HTMLElement>(null)
  const drag = useRef<{ pointerId: number; x: number; y: number; origin: Position } | null>(null)
  const manuallyPositioned = useRef(false)
  const [position, setPosition] = useState<Position | null>(null)
  const [dragging, setDragging] = useState(false)
  const constrain = useCallback((next: Position) => {
    const box = element.current?.getBoundingClientRect()
    return {
      x: Math.max(margin, Math.min(next.x, window.innerWidth - (box?.width ?? 0) - margin)),
      y: Math.max(margin, Math.min(next.y, window.innerHeight - (box?.height ?? 0) - margin)),
    }
  }, [])
  const initialPosition = useCallback(() => {
    const box = element.current?.getBoundingClientRect()
    const table = element.current?.closest('.production-comment-list-space')?.querySelector('.production-workspace-table thead')?.getBoundingClientRect()
    return constrain({ x: (window.innerWidth - (box?.width ?? 0)) / 2, y: table ? table.bottom + margin : 120 })
  }, [constrain])
  useLayoutEffect(() => {
    if (!visible || !element.current) return
    const resize = () => {
      setPosition((current) => {
        const next = current && manuallyPositioned.current ? constrain(current) : initialPosition()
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
  }, [visible, constrain, initialPosition])

  const stop = (event: PointerEvent<HTMLElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  return {
    element,
    style: position ? { left: position.x, top: position.y } : { left: '50%', top: 120, transform: 'translateX(-50%)' },
    dragging,
    surface: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0 || !element.current) return
        const target = event.target instanceof Element ? event.target : null
        if (target?.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"]') && !target.closest('[data-draft-bar-handle]')) return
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
        manuallyPositioned.current = true
        setPosition(constrain({ x: current.origin.x + event.clientX - current.x, y: current.origin.y + event.clientY - current.y }))
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onLostPointerCapture: () => { drag.current = null; setDragging(false) },
    },
    handle: {
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home'].includes(event.key) || !element.current) return
        event.preventDefault()
        event.stopPropagation()
        const box = element.current.getBoundingClientRect()
        const step = event.shiftKey ? 40 : 16
        const x = box.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0)
        const y = box.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0)
        manuallyPositioned.current = event.key !== 'Home'
        setPosition(event.key === 'Home' ? initialPosition() : constrain({ x, y }))
      },
    },
  }
}
