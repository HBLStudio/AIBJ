import { useEffect, type ReactNode } from 'react'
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
  subtitle: string
  onClose: () => void
  headerRight?: ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open || typeof document === 'undefined') return null
  return createPortal(
    <div data-header-popover className="fixed inset-x-0 bottom-0 top-[68px] z-40">
      <button type="button" aria-label={`关闭${title}`} className="ui-overlay absolute inset-0" onClick={onClose} />
      <aside role="dialog" aria-label={ariaLabel} aria-modal="true" className="ui-drawer absolute right-0 top-0 flex h-full w-[min(440px,100vw)] flex-col border-l border-[#d7ddd5] bg-white shadow-[-18px_0_42px_rgba(21,36,30,0.16)]">
        <header className="flex items-start justify-between gap-3 border-b border-[#e7ece8] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[12px] text-[#849087]">{title}</p>
            <h2 className="mt-1 text-lg font-semibold leading-snug text-[#2a3c45]">{subtitle}</h2>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerRight}
            <button type="button" aria-label={`关闭${title}`} title={`关闭${title}`} onClick={onClose} className="grid size-9 place-items-center rounded-md border border-[#d7ddd5] bg-white text-[#52605a] hover:border-[#8fbcb0] hover:text-[#087f68]"><PanelRightClose size={18} /></button>
          </div>
        </header>
        {children}
      </aside>
    </div>,
    document.body,
  )
}
