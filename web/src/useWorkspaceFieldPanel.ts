import { useLayoutEffect, type RefObject } from 'react'

export function useWorkspaceFieldPanel(open: boolean, setOpen: (open: boolean) => void, rootRef: RefObject<HTMLDivElement | null>, triggerRef: RefObject<HTMLButtonElement | null>) {
  useLayoutEffect(() => {
    if (!open) return
    const root = rootRef.current
    const panel = root?.querySelector<HTMLElement>('[role="dialog"]')
    if (!root || !panel) return
    const position = () => {
      const bounds = root.getBoundingClientRect()
      const below = window.innerHeight - bounds.bottom - 20
      const above = bounds.top - 20
      const upward = below < 220 && above > below
      panel.toggleAttribute('data-open-above', upward)
      panel.style.setProperty('--field-panel-space', `${Math.max(160, upward ? above : below)}px`)
    }
    position()
    panel.querySelector('input')?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => { if (!root.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus({ preventScroll: true })
    }
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open, rootRef, setOpen, triggerRef])
}
