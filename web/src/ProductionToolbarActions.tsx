import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { UiButton } from './UiButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

export function ProductionToolbarActions({ children, selectedCount }: { children: ReactNode; selectedCount: number }) {
  const [open, setOpen] = useState(false)
  const actionMenu = useWorkspaceActionMenu()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  if (actionMenu) return children
  return <div ref={root} className="production-toolbar-secondary relative shrink-0" onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation(); setOpen(false)
      root.current?.querySelector<HTMLButtonElement>('.production-toolbar-secondary-trigger')?.focus()
    }
  }}>
    <UiButton data-production-action-menu-toggle className="production-toolbar-secondary-trigger" icon={ChevronDown} aria-label="导出与批量" aria-expanded={open} onClick={() => setOpen(value => !value)}>导出与批量{selectedCount > 0 ? `（${selectedCount}）` : ''}</UiButton>
    <div data-open={open || undefined} className="production-toolbar-secondary-content flex items-center gap-2" onClick={event => {
      if (event.target instanceof Element && event.target.closest('button')) setOpen(false)
    }}>{children}</div>
  </div>
}
