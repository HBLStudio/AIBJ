import { useEffect, useRef, type RefObject } from 'react'

export function useIdentityPanelFocus(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
  initialFocusRef: RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const closeRef = useRef(onClose)
  const openRef = useRef(open)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  closeRef.current = onClose
  openRef.current = open
  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!restoreFocusRef.current || !panel?.contains(document.activeElement)) {
      restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    }
    const trigger = restoreFocusRef.current
    initialFocusRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeRef.current()
      }
      if (event.key !== 'Tab') return
      const items = [...(panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]),input:not([disabled]),select:not([disabled]),[href],[tabindex]:not([tabindex="-1"])',
      ) ?? [])].filter((element) => element.getClientRects().length > 0)
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      requestAnimationFrame(() => {
        // The first StrictMode cleanup still has its panel mounted.
        if (openRef.current && panel?.isConnected) return
        if (trigger?.isConnected) trigger.focus()
      })
    }
  }, [open, panelRef, initialFocusRef])
}
