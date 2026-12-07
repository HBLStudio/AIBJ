import { Children, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis } from 'lucide-react'
import { useOperationSettings } from './operationSettings'
import { WorkspaceActionMenuContext, useWorkspaceActionMenu, type WorkspaceMenuAnchor } from './workspaceActionMenuContext'
import { UiButton } from './UiButton'

export function WorkspaceActionMenu({ children }: { children: ReactNode }) {
  const enabled = useOperationSettings().workspaceActionMode === 'context-menu'
  const menuId = useId()
  const [anchor, setAnchor] = useState<WorkspaceMenuAnchor | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [rowSlot, setRowSlot] = useState<HTMLDivElement | null>(null)
  const [listSlot, setListSlot] = useState<HTMLDivElement | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = (restoreFocus = false) => {
    if (restoreFocus) anchor?.element.focus({ preventScroll: true })
    setExpanded(false)
  }
  const open = (next: WorkspaceMenuAnchor) => { setAnchor(next); setExpanded(true) }

  useLayoutEffect(() => {
    const popup = panel.current
    if (!enabled || !expanded || !anchor || !popup || !rowSlot || !listSlot) return
    const position = () => {
      const { offsetWidth: width, offsetHeight: height } = popup
      const viewport = document.documentElement
      popup.style.left = `${Math.max(8, Math.min(anchor.x, viewport.clientWidth - width - 8))}px`
      popup.style.top = `${Math.max(8, Math.min(anchor.y, viewport.clientHeight - height - 8))}px`
    }
    position()
    popup.scrollTop = 0
    ;(popup.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? popup).focus({ preventScroll: true })
    const resize = new ResizeObserver(position)
    resize.observe(popup)
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !popup.contains(event.target) && !event.target.closest('[data-workspace-row-menu],[data-workspace-list-menu]')) setExpanded(false)
    }
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && popup.contains(event.target))) setExpanded(false)
    }
    const navigate = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault()
        event.stopPropagation()
        anchor.element.focus({ preventScroll: true })
        setExpanded(false)
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return
      event.preventDefault()
      event.stopPropagation()
      const items = Array.from(popup.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')).filter((item) => item.getClientRects().length)
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[index]?.focus({ preventScroll: true })
      items[index]?.scrollIntoView({ block: 'nearest' })
    }
    popup.addEventListener('keydown', navigate, true)
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', position)
    return () => {
      resize.disconnect()
      popup.removeEventListener('keydown', navigate, true)
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', position)
    }
  }, [enabled, expanded, anchor, rowSlot, listSlot])

  return <WorkspaceActionMenuContext.Provider value={enabled ? { anchor, expanded, menuId, rowSlot, listSlot, open, close } : null}>
    {children}
    {enabled && createPortal(<div ref={panel} id={menuId} hidden={!expanded} data-workspace-action-menu role="menu" aria-label={anchor?.row ? '单据操作' : '列表操作'} tabIndex={-1}
      className="ui-menu workspace-action-menu"
      onContextMenu={(event) => event.preventDefault()}>
      <div ref={setRowSlot} hidden={!anchor?.row} role="group" aria-label="当前单据" className="empty:hidden" />
      <div ref={setListSlot} role="group" aria-label="列表操作" className="empty:hidden" />
    </div>, document.body)}
  </WorkspaceActionMenuContext.Provider>
}

export function WorkspaceRowMenuTrigger({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const menu = useWorkspaceActionMenu()
  if (!menu) return children
  const expanded = menu.expanded && menu.anchor?.row === id
  return <button type="button" className="min-h-8 min-w-8 rounded-control text-brand hover:bg-brand-surface focus-visible:outline-2 focus-visible:outline-brand"
      data-workspace-row-menu={id} aria-label={`单据操作 ${label}`} title="单据操作" aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded ? menu.menuId : undefined}
      onDoubleClick={(event) => event.stopPropagation()} onClick={(event) => {
        event.stopPropagation()
        const rect = event.currentTarget.getBoundingClientRect()
        if (expanded) menu.close(true)
        else menu.open({ x: rect.left, y: rect.bottom, element: event.currentTarget, row: id })
      }}>{children}</button>
}

export function WorkspaceRowActionMenu({ id, documentNo, sku, children, cell }: { id: string; documentNo?: string | null; sku?: string | null; children: ReactNode; cell: (contents: ReactNode) => ReactNode }) {
  const menu = useWorkspaceActionMenu()
  if (!menu) return cell(children)
  if (menu.anchor?.row !== id || !menu.rowSlot) return null
  return createPortal(<div className="workspace-menu-row-actions" onClick={(event) => event.stopPropagation()}>
    <p className="workspace-menu-heading">{documentNo?.trim() || '单据号未填写'} · {sku?.trim() || 'SKU 未填写'}</p>{children}
  </div>, menu.rowSlot)
}

export function WorkspaceListMenuTrigger() {
  const menu = useWorkspaceActionMenu()
  if (!menu) return null
  const expanded = menu.expanded && !menu.anchor?.row
  return <UiButton icon={Ellipsis} className="shrink-0 whitespace-nowrap" data-workspace-list-menu data-production-action-menu-toggle aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded ? menu.menuId : undefined}
    onClick={(event) => {
      const rect = event.currentTarget.getBoundingClientRect()
      if (expanded) menu.close(true)
      else menu.open({ x: rect.left, y: rect.bottom, element: event.currentTarget })
    }} title="也可在列表中点击鼠标右键">菜单</UiButton>
}

export function WorkspaceListActionMenu({ label, leading, emptyMessage, children }: { label: string; leading?: ReactNode; emptyMessage?: string; children: ReactNode }) {
  const menu = useWorkspaceActionMenu()
  if (!menu?.listSlot) return null
  const hasActions = Children.toArray(children).some(Boolean)
  return createPortal(<div data-workspace-action-section data-workspace-action-bar>
    <p className="workspace-menu-section-label">{label}</p>
    {leading}
    {hasActions ? children : emptyMessage ? <p data-workspace-action-empty className="px-2.5 py-2 text-xs text-muted">{emptyMessage}</p> : null}
  </div>, menu.listSlot)
}
