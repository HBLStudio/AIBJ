import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PanelRightClose } from 'lucide-react'

export function HeaderCenterDrawer({
  open,
  ariaLabel,
  title,
  subtitle,
  onClose,
  headerRight,
  children,
}: {
  open: boolean
  ariaLabel: string
  title: string
  subtitle?: string
  onClose: () => void
  headerRight?: ReactNode
  children: ReactNode
}) {
  const drawerRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    if (!open) return
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
      if (dialogs.at(-1) !== drawerRef.current) return
      onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      const target = restoreFocusRef.current
      window.requestAnimationFrame(() => { if (target?.isConnected) target.focus() })
    }
  }, [open])
  const trapFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return
    const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
    if (dialogs.at(-1) !== drawerRef.current) return
    const focusable = [...(drawerRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    ) ?? [])].filter((element) => element.getClientRects().length > 0)
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }
  if (!open || typeof document === 'undefined') return null
  return createPortal(
    <div data-header-popover className="fixed inset-x-0 bottom-0 top-[68px] z-40">
      <button type="button" aria-label={`关闭${title}`} className="ui-overlay absolute inset-0" onClick={onClose} />
      <aside ref={drawerRef} role="dialog" aria-label={ariaLabel} aria-modal="true" onKeyDown={trapFocus} className="ui-drawer absolute right-0 top-0 flex h-full w-[min(440px,100vw)] flex-col border-l border-[#d7ddd5] bg-white shadow-[-18px_0_42px_rgba(21,36,30,0.16)]">
        <header className="flex items-start justify-between gap-3 border-b border-[#e7ece8] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[12px] text-[#849087]">{title}</p>
            {subtitle && <h2 className="mt-1 text-lg font-semibold leading-snug text-[#2a3c45]">{subtitle}</h2>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerRight}
            <button ref={closeButtonRef} type="button" aria-label={`关闭${title}`} title={`关闭${title}`} onClick={onClose} className="grid size-9 place-items-center rounded-md border border-[#d7ddd5] bg-white text-[#52605a] hover:border-[#8fbcb0] hover:text-[#087f68]"><PanelRightClose size={18} /></button>
          </div>
        </header>
        {children}
      </aside>
    </div>,
    document.body,
  )
}
