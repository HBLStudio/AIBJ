import { useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export function IdentityFloatingPanel({ anchorRef, panelRef, label, width, className, children }: {
  anchorRef: RefObject<HTMLElement | null>
  panelRef: RefObject<HTMLDivElement | null>
  label: string
  width: number
  className: string
  children: ReactNode
}) {
  const [style, setStyle] = useState<CSSProperties>({})
  useLayoutEffect(() => {
    const update = () => {
      const anchor = anchorRef.current?.getBoundingClientRect()
      if (!anchor) return
      const actualWidth = Math.min(width, window.innerWidth - 24)
      const top = Math.max(12, anchor.bottom + 8)
      setStyle({
        left: Math.max(12, Math.min(anchor.right - actualWidth, window.innerWidth - actualWidth - 12)),
        top, width: actualWidth, maxHeight: Math.max(80, window.innerHeight - top - 12),
      })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchorRef, width])
  return createPortal(<div ref={panelRef} data-floating-window role="dialog" aria-modal="true" aria-label={label}
    style={style} className={`ui-menu fixed z-[80] rounded-xl border border-border-strong bg-white text-sm shadow-xl shadow-[#15241e]/10 ${className}`}>
    {children}
  </div>, document.body)
}
