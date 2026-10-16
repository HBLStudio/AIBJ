import { useEffect, useRef, type RefObject } from 'react'

export function useNewQuoteDialogFocus(dialogRef: RefObject<HTMLElement | null>, busy: boolean, onClose: () => void) {
  const currentRef = useRef({ busy, onClose })
  currentRef.current = { busy, onClose }
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLButtonElement>('button[aria-label="关闭弹窗"]')?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const nested = target?.closest<HTMLElement>('[role="dialog"]')
      if (nested && nested !== dialogRef.current) return
      if (event.key === 'Escape') {
        if (event.defaultPrevented || currentRef.current.busy) return
        event.preventDefault()
        currentRef.current.onClose()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      if (!focusable.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      if (previous?.isConnected) previous.focus()
    }
  }, [dialogRef])
}
