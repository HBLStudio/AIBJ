import { useEffect, useRef } from 'react'

export function isSaveShortcut(event: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  defaultPrevented?: boolean
}) {
  if (event.defaultPrevented || event.isComposing) return false
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false
  return event.key === 's' || event.key === 'S'
}

export function canInvokeDetailSave(canInvoke: boolean, blockingModal: boolean) {
  return canInvoke && !blockingModal
}

function isLaidOut(element: Element) {
  return element.getClientRects().length > 0
}

export function useDetailSaveShortcut(options: { canInvoke: boolean; onSave: () => void }) {
  const canInvokeRef = useRef(options.canInvoke)
  const onSaveRef = useRef(options.onSave)
  canInvokeRef.current = options.canInvoke
  onSaveRef.current = options.onSave
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return
      event.preventDefault()
      const blockingModal = [...document.querySelectorAll('[aria-modal="true"]')].some(isLaidOut)
      if (!canInvokeDetailSave(canInvokeRef.current, blockingModal)) return
      onSaveRef.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}
