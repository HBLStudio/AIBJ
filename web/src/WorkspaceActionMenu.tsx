import { Children, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis } from 'lucide-react'
import { useOperationSettings } from './operationSettings'
import { isWorkspaceRowElementSelected, WorkspaceActionMenuContext, useWorkspaceActionMenu, type WorkspaceActionMenuMode, type WorkspaceMenuAnchor } from './workspaceActionMenuContext'
import { UiButton } from './UiButton'
import { availableMenuItems, focusMenuItem, navigateMenuItems } from './workspaceMenuNavigation'

export function WorkspaceActionMenu({ children }: { children: ReactNode }) {
  const enabled = useOperationSettings().workspaceActionMode === 'context-menu'
  const menuId = useId()
  const [anchor, setAnchor] = useState<WorkspaceMenuAnchor | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [rowSlot, setRowSlot] = useState<HTMLDivElement | null>(null)
  const [listSlot, setListSlot] = useState<HTMLDivElement | null>(null)
  const [submenuSlot, setSubmenuSlot] = useState<HTMLDivElement | null>(null)
  const [activeSubmenuId, setActiveSubmenu] = useState<string | null>(null)
  const menuRoot = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = (restoreFocus = false) => {
    if (restoreFocus) anchor?.element.focus({ preventScroll: true })
    setExpanded(false)
  }
  const open = (next: WorkspaceMenuAnchor) => {
    setActiveSubmenu(null)
    setAnchor(next)
    setExpanded(true)
  }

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
    const items = availableMenuItems(popup)
    const firstCategory = anchor.row ? undefined : items.find(item => item.hasAttribute('data-workspace-operation-category'))
    const focusTarget = firstCategory ?? items[0] ?? popup
    focusTarget.focus({ preventScroll: true })
    const resize = new ResizeObserver(position)
    resize.observe(popup)
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !menuRoot.current?.contains(event.target) && !event.target.closest('[data-workspace-row-menu],[data-workspace-list-menu]')) setExpanded(false)
    }
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && menuRoot.current?.contains(event.target))) setExpanded(false)
    }
    const navigate = (event: KeyboardEvent) => {
      if (!(event.target instanceof Element) || event.target.closest('[role="dialog"]')) return
      if (event.key === 'Escape' || event.key === 'ArrowLeft') {
        const category = popup.querySelector<HTMLButtonElement>('[data-workspace-operation-category][aria-expanded="true"]')
        if (category) {
          event.preventDefault()
          event.stopPropagation()
          setActiveSubmenu(null)
          focusMenuItem(category)
          return
        }
      }
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault()
        event.stopPropagation()
        anchor.element.focus({ preventScroll: true })
        setExpanded(false)
        return
      }
      if (!navigateMenuItems(popup, event.key)) return
      event.preventDefault()
      event.stopPropagation()
      setActiveSubmenu(null)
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

  return <WorkspaceActionMenuContext.Provider value={enabled ? { anchor, expanded, mode, menuId, rowSlot, listSlot, submenuSlot, activeSubmenuId, setActiveSubmenu, open, close } : null}>
    {children}
    {enabled && createPortal(<div ref={menuRoot} data-workspace-menu-root>
      <div ref={panel} id={menuId} hidden={!expanded} data-workspace-action-menu data-menu-mode={mode} role={expanded ? 'menu' : undefined} aria-label={expanded ? (anchor?.row ? '单据操作' : '列表操作') : undefined} tabIndex={-1}
        className="ui-menu workspace-action-menu"
        onPointerMove={(event) => {
          if (event.pointerType !== 'mouse') return
          const item = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') : null
          if (item && event.currentTarget.contains(item) && document.activeElement !== item) item.focus({ preventScroll: true })
        }}
        onContextMenu={(event) => {
          if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
          event.preventDefault()
          event.stopPropagation()
        }}>
        <div ref={setRowSlot} hidden={!anchor?.row} role="group" aria-label="当前单据" className="empty:hidden" />
        <div ref={setListSlot} role="group" aria-label={mode === 'list' ? '列表操作' : mode === 'row-batch' ? '批量操作' : '本单操作'} className="workspace-menu-list-slot" />
      </div>
      <div ref={setSubmenuSlot} />
    </div>, document.body)}
  </WorkspaceActionMenuContext.Provider>
}

export function WorkspaceRowMenuTrigger({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const menu = useWorkspaceActionMenu()
  if (!menu) return children
  const expanded = menu.expanded && menu.anchor?.element.dataset.workspaceRowMenu === id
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
  return createPortal(<div className="workspace-menu-row-actions" onClick={(event) => event.stopPropagation()}>
    <div className="workspace-menu-heading" title={heading}>
      <span className="workspace-menu-heading-label">当前单据</span>
      <span className="workspace-menu-heading-value">{heading}</span>
    </div>{children}
  </div>, menu.rowSlot)
}

export function WorkspaceListMenuTrigger() {
  const menu = useWorkspaceActionMenu()
  if (!menu) return null
  const expanded = menu.expanded && menu.anchor?.element.hasAttribute('data-workspace-list-menu')
  return <UiButton icon={Ellipsis} className="shrink-0 whitespace-nowrap !text-[13px] font-medium border-border hover:border-[#c3e2d6] hover:bg-brand-surface hover:text-brand data-[active]:border-[#c3e2d6] data-[active]:bg-brand-surface data-[active]:text-brand" data-workspace-list-menu data-production-action-menu-toggle data-active={expanded || undefined} aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded ? menu.menuId : undefined}
    onClick={(event) => {
      const rect = event.currentTarget.getBoundingClientRect()
      if (expanded) menu.close(true)
      else menu.open({ x: rect.left, y: rect.bottom + 4, anchorRect: rect, align: 'start', element: event.currentTarget })
    }} title="也可在列表中点击鼠标右键">菜单</UiButton>
}

export function WorkspaceListActionMenu({ label, listLabel = '列表操作', listActions, leading, children }: { label: string; listLabel?: string; listActions?: ReactNode; leading?: ReactNode; children: ReactNode }) {
  const menu = useWorkspaceActionMenu()
  if (!menu?.listSlot) return null
  const rowOnly = menu.mode === 'row-single'
  const showListSection = menu.mode === 'list' && Children.count(listActions) > 0
  return createPortal(<div className="workspace-menu-section" data-workspace-action-section data-workspace-action-bar>
    <div data-workspace-batch-section>
      <p className="workspace-menu-section-label">{rowOnly ? '本单操作' : menu.mode === 'row-batch' ? '批量操作' : label}</p>
      {!rowOnly && leading}
      {children}
    </div>
    {showListSection && <div data-workspace-list-section>
      <div className="workspace-menu-separator" role="separator" />
      <p className="workspace-menu-section-label">{listLabel}</p>
      {listActions}
    </div>}
  </div>, menu.listSlot)
}
