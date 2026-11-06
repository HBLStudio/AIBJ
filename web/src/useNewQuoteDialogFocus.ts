import { useEffect, useRef, type RefObject } from 'react'

function available(element: HTMLElement) {
  return element.isConnected && !element.matches(':disabled') && !element.closest('[hidden], [inert], [aria-hidden="true"]')
    && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'
}

function focusableIn(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]'))
    .filter((element) => element.tabIndex >= 0 && available(element)
      && element.closest('[role="dialog"]') === root.closest('[role="dialog"]'))
}

function ownedPopups(dialog: HTMLElement) {
  const popups = new Map<HTMLElement, HTMLElement>()
  for (const control of dialog.querySelectorAll<HTMLElement>('[aria-expanded="true"][aria-controls]')) {
    if (control.closest('[role="dialog"]') !== dialog) continue
    for (const id of (control.getAttribute('aria-controls') ?? '').split(/\s+/)) {
      const list = document.getElementById(id)
      const popup = list?.closest<HTMLElement>('[data-field-select-menu]') ?? list
      if (popup && available(popup)) popups.set(control, popup)
    }
  }
  return popups
}

function topDialog(except?: HTMLElement) {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'))
    .filter((element) => element !== except && available(element)).at(-1)
}

function focusInside(dialog: HTMLElement) {
  const controls = focusableIn(dialog)
  const initial = controls.find((element) => element.hasAttribute('data-dialog-initial-focus'))
    ?? controls.find((element) => element.getAttribute('aria-label') === '关闭弹窗')
  if (!dialog.hasAttribute('tabindex')) dialog.tabIndex = -1
  ;(initial ?? controls[0] ?? dialog).focus({ preventScroll: true })
}

export function useNewQuoteDialogFocus(dialogRef: RefObject<HTMLElement | null>, busy: boolean, onClose: () => void) {
  const currentRef = useRef({ busy, onClose })
  currentRef.current = { busy, onClose }
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    focusInside(dialog)
    // A child can unmount at document level before this window bubble listener runs.
    // Keep the original owner even when focus starts outside every dialog.
    const keyOwners = new WeakMap<KeyboardEvent, HTMLElement | undefined>()
    const captureKeyOwner = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') keyOwners.set(event, topDialog())
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.key !== 'Tab') return
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || (event.key === 'Escape' && event.repeat) || keyOwners.get(event) !== dialog) return
      const target = event.target instanceof HTMLElement ? event.target : null
      const popups = ownedPopups(dialog)
      if (event.key === 'Escape') {
        if (popups.size || target?.closest('[role="listbox"], [role="menu"], [data-field-select-menu]')) return
        if (currentRef.current.busy) return
        event.preventDefault()
        currentRef.current.onClose()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = focusableIn(dialog).flatMap((control) => {
        const popup = popups.get(control)
        // Portals appear at the end of body; logically they follow their trigger.
        return popup && !dialog.contains(popup) ? [control, ...focusableIn(popup)] : [control]
      })
      if (!focusable.length) {
        event.preventDefault()
        dialog.focus({ preventScroll: true })
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (popups.size) {
        const current = focusable.indexOf(document.activeElement as HTMLElement)
        const next = current < 0 ? (event.shiftKey ? focusable.length - 1 : 0)
          : (current + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length
        event.preventDefault()
        focusable[next].focus({ preventScroll: true })
        return
      }
      if (!focusable.includes(document.activeElement as HTMLElement)
        || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus({ preventScroll: true })
      }
    }
    window.addEventListener('keydown', captureKeyOwner, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', captureKeyOwner, true)
      window.removeEventListener('keydown', handleKeyDown)
      if (previous && previous !== document.body && available(previous)) previous.focus({ preventScroll: true })
      else {
        const parent = topDialog(dialog)
        if (parent) focusInside(parent)
      }
    }
  }, [dialogRef])
}
