import { Children, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis } from 'lucide-react'
import { useOperationSettings } from './operationSettings'
import { isWorkspaceRowElementSelected, WorkspaceActionMenuContext, useWorkspaceActionMenu, type WorkspaceActionMenuMode, type WorkspaceMenuAnchor } from './workspaceActionMenuContext'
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
    if (!enabled || !expanded || !anchor?.row) return
    const row = anchor.element.closest('tr')
    if (!row || !row.isConnected) return
    row.dataset.contextTarget = 'true'
    return () => { delete row.dataset.contextTarget }
  }, [enabled, expanded, anchor])

  useLayoutEffect(() => {
    const popup = panel.current
    if (!enabled || !expanded || !anchor || !popup || !rowSlot || !listSlot) return
    const position = () => {
      const pad = 8
      const width = popup.offsetWidth
      const height = popup.offsetHeight
      const vw = document.documentElement.clientWidth
      const vh = document.documentElement.clientHeight
      let left: number
      let top: number
      let originX: 'left' | 'right' = 'left'
      let originY: 'top' | 'bottom' = 'top'
      if (anchor.anchorRect) {
        const rect = anchor.anchorRect
        if (anchor.align === 'end') {
          left = rect.right - width
          originX = 'right'
        } else {
          left = rect.left
          originX = 'left'
        }
        if (left + width + pad > vw) { left = vw - width - pad; originX = 'right' }
        if (left < pad) { left = pad; originX = 'left' }
        const below = rect.bottom + 4
        const above = rect.top - height - 4
        if (below + height + pad <= vh || above < pad) {
          top = Math.max(pad, Math.min(below, vh - height - pad))
          originY = 'top'
        } else {
          top = above
          originY = 'bottom'
        }
      } else {
        if (anchor.x + width + pad <= vw) {
          left = Math.max(pad, anchor.x)
          originX = 'left'
        } else if (anchor.x - width >= pad) {
          left = anchor.x - width
          originX = 'right'
        } else {
          left = Math.max(pad, vw - width - pad)
          originX = 'right'
        }
        if (anchor.y + height + pad <= vh) {
          top = Math.max(pad, anchor.y)
          originY = 'top'
        } else if (anchor.y - height >= pad) {
          top = anchor.y - height
          originY = 'bottom'
        } else {
          top = Math.max(pad, vh - height - pad)
          originY = 'bottom'
        }
      }
      popup.style.left = `${Math.round(left)}px`
      popup.style.top = `${Math.round(top)}px`
      popup.style.transformOrigin = `${originY} ${originX}`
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

  const mode: WorkspaceActionMenuMode = anchor?.row ? (anchor.rowSelected ? 'row-batch' : 'row-single') : 'list'

  return <WorkspaceActionMenuContext.Provider value={enabled ? { anchor, expanded, mode, menuId, rowSlot, listSlot, open, close } : null}>
    {children}
    {enabled && createPortal(<div ref={panel} id={menuId} hidden={!expanded} data-workspace-action-menu data-menu-mode={mode} role="menu" aria-label={anchor?.row ? '单据操作' : '列表操作'} tabIndex={-1}
      className="ui-menu workspace-action-menu"
      onMouseOver={(event) => {
        const item = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') : null
        if (item && panel.current?.contains(item) && document.activeElement !== item) item.focus({ preventScroll: true })
      }}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation() }}>
      <div ref={setRowSlot} hidden={!anchor?.row} role="group" aria-label="当前单据" className="empty:hidden" />
      <div ref={setListSlot} hidden={mode === 'row-single'} role="group" aria-label={mode === 'row-batch' ? '批量操作' : '列表操作'} className="empty:hidden" />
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
        else menu.open({ x: rect.left, y: rect.bottom + 4, anchorRect: rect, align: 'start', element: event.currentTarget, row: id, rowSelected: isWorkspaceRowElementSelected(event.currentTarget) })
      }}>{children}</button>
}

export function WorkspaceRowActionMenu({ id, documentNo, sku, children, cell }: { id: string; documentNo?: string | null; sku?: string | null; children: ReactNode; cell: (contents: ReactNode) => ReactNode }) {
  const menu = useWorkspaceActionMenu()
  if (!menu) return cell(children)
  if (menu.anchor?.row !== id || !menu.rowSlot) return null
  const heading = `${documentNo?.trim() || '单据号未填写'} · ${sku?.trim() || 'SKU 未填写'}`
  return createPortal(<div className="workspace-menu-row-actions" data-compact-row={menu.mode === 'row-batch' || undefined} onClick={(event) => event.stopPropagation()}>
    <div className="workspace-menu-heading" title={heading}><span>{heading}</span></div>{children}
  </div>, menu.rowSlot)
}

export function WorkspaceListMenuTrigger() {
  const menu = useWorkspaceActionMenu()
  if (!menu) return null
  const expanded = menu.expanded && !menu.anchor?.row
  return <UiButton icon={Ellipsis} className="shrink-0 whitespace-nowrap !text-[13px] font-medium border-border hover:border-[#c3e2d6] hover:bg-brand-surface hover:text-brand data-[active]:border-[#c3e2d6] data-[active]:bg-brand-surface data-[active]:text-brand" data-workspace-list-menu data-production-action-menu-toggle data-active={expanded || undefined} aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded ? menu.menuId : undefined}
    onClick={(event) => {
      const rect = event.currentTarget.getBoundingClientRect()
      if (expanded) menu.close(true)
      else menu.open({ x: rect.left, y: rect.bottom + 4, anchorRect: rect, align: 'start', element: event.currentTarget })
    }} title="也可在列表中点击鼠标右键">菜单</UiButton>
}

export function WorkspaceListActionMenu({ label, listLabel = '列表操作', listActions, leading, selectedCount, keepBatchMounted, emptyMessage, children }: { label: string; listLabel?: string; listActions?: ReactNode; leading?: ReactNode; selectedCount?: number; keepBatchMounted?: boolean; emptyMessage?: string; children: ReactNode }) {
  const menu = useWorkspaceActionMenu()
  if (!menu?.listSlot || (menu.mode === 'row-single' && !keepBatchMounted)) return null
  const hasListActions = Children.toArray(listActions).some(Boolean)
  const hasBatchActions = Children.toArray(children).some(Boolean)
  const showListSection = menu.mode === 'list' && hasListActions
  const showBatchActions = hasBatchActions && (selectedCount === undefined || selectedCount > 0)
  return createPortal(<div className="workspace-menu-section" data-workspace-action-section data-workspace-action-bar>
    {showListSection && <div data-workspace-list-section>
      <p className="workspace-menu-section-label">{listLabel}</p>
      {listActions}
    </div>}
    {showListSection && (showBatchActions || (menu.mode === 'list' && hasBatchActions)) && <div className="workspace-menu-separator" role="separator" />}
    {(showBatchActions || keepBatchMounted) && <div data-workspace-batch-section hidden={!showBatchActions}>
      <p className="workspace-menu-section-label">{label}</p>
      {leading}
      {children}
    </div>}
    {showBatchActions ? null : menu.mode === 'list' && hasBatchActions ? (
      <p data-workspace-batch-hint className="px-2.5 py-1.5 text-xs text-subtle">勾选记录后可进行批量操作</p>
    ) : !showListSection && emptyMessage ? (
      <p data-workspace-action-empty className="px-2.5 py-2 text-xs text-muted">{emptyMessage}</p>
    ) : null}
  </div>, menu.listSlot)
}
