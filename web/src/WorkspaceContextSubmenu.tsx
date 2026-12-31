import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import { availableMenuItems, focusMenuItem, navigateMenuItems } from './workspaceMenuNavigation'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

const margin = 8
const gap = 3
const preferredWidth = 288
const minimumSideWidth = 228

function horizontalPosition(menu: HTMLElement) {
  const menuLeft = menu.offsetLeft
  const menuRight = menuLeft + menu.offsetWidth
  const rightSpace = document.documentElement.clientWidth - margin - menuRight - gap
  const leftSpace = menuLeft - margin - gap
  if (Math.max(rightSpace, leftSpace) < minimumSideWidth) {
    return { layout: 'stacked', left: menuLeft, width: menu.offsetWidth }
  }
  if (rightSpace >= preferredWidth || rightSpace >= leftSpace) {
    return { layout: 'right', left: menuRight + gap, width: Math.min(preferredWidth, rightSpace) }
  }
  const width = Math.min(preferredWidth, leftSpace)
  return { layout: 'left', left: menuLeft - gap - width, width }
}

type Props = {
  category: { id: string; label: string; icon: LucideIcon; variant: 'primary' | 'secondary' | 'warning' | 'danger' }
  workspaceMenu: NonNullable<ReturnType<typeof useWorkspaceActionMenu>>
  children: ReactNode
}

export function WorkspaceContextSubmenu({ category, workspaceMenu, children }: Props) {
  const { activeSubmenuId, anchor, expanded, setActiveSubmenu, submenuSlot } = workspaceMenu
  const { id, label, icon: Icon, variant } = category
  const menuId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef<number>(undefined)
  const open = expanded && activeSubmenuId === menuId

  useLayoutEffect(() => () => window.clearTimeout(hoverTimer.current), [anchor, expanded])

  useLayoutEffect(() => {
    const button = trigger.current
    const popup = panel.current
    const parent = button?.closest<HTMLElement>('[data-workspace-action-menu]')
    if (!open || !button || !popup || !parent) return

    const position = () => {
      const horizontal = horizontalPosition(parent)
      const maxHeight = document.documentElement.clientHeight - margin * 2
      popup.dataset.workspaceSubmenuLayout = horizontal.layout
      popup.style.left = horizontal.left + 'px'
      popup.style.width = horizontal.width + 'px'
      popup.style.maxHeight = maxHeight + 'px'
      const height = popup.offsetHeight
      const top = horizontal.layout === 'stacked' ? parent.offsetTop : button.getBoundingClientRect().top
      popup.style.top = Math.round(Math.max(margin, Math.min(top, maxHeight + margin - height))) + 'px'
    }
    position()
    popup.scrollTop = 0
    const resize = new ResizeObserver(position)
    resize.observe(parent)
    resize.observe(popup)
    parent.addEventListener('scroll', position)
    window.addEventListener('resize', position)
    return () => {
      resize.disconnect()
      parent.removeEventListener('scroll', position)
      window.removeEventListener('resize', position)
    }
  }, [open, submenuSlot])

  const enter = () => {
    window.clearTimeout(hoverTimer.current)
    setActiveSubmenu(menuId)
    requestAnimationFrame(() => {
      const popup = panel.current
      if (!popup || popup.hidden) return
      const items = availableMenuItems(popup)
      const firstAction = items.find(item => !item.hasAttribute('data-workspace-submenu-back'))
      focusMenuItem(firstAction ?? items[0] ?? popup)
    })
  }

  const back = () => {
    setActiveSubmenu(null)
    requestAnimationFrame(() => {
      const button = trigger.current
      if (button?.getClientRects().length) focusMenuItem(button)
    })
  }

  return <>
    <button ref={trigger} type="button" role="menuitem" tabIndex={-1} data-workspace-operation-category={id}
      aria-haspopup="menu" aria-expanded={open} aria-controls={submenuSlot ? menuId : undefined}
      className="workspace-menu-item" data-accent={variant === 'primary' || undefined} data-warning={variant === 'warning' || undefined} data-danger={variant === 'danger' || undefined}
      onPointerEnter={event => {
        if (event.pointerType !== 'mouse' || open) return
        const parent = event.currentTarget.closest<HTMLElement>('[data-workspace-action-menu]')
        if (!parent || horizontalPosition(parent).layout === 'stacked') return
        // Give the pointer time to cross adjacent categories on its way to an open submenu.
        hoverTimer.current = window.setTimeout(() => setActiveSubmenu(menuId), 150)
      }}
      onPointerLeave={() => window.clearTimeout(hoverTimer.current)}
      onClick={enter}
      onKeyDown={event => {
        if (event.key !== 'ArrowRight') return
        event.preventDefault()
        event.stopPropagation()
        enter()
      }}>
      <Icon size={15} aria-hidden="true" />
      <span className="workspace-menu-label">{label}</span>
      <ChevronRight size={14} aria-hidden="true" />
    </button>
    {/* Keep actions mounted so confirmation dialogs can stay open after the menu closes. */}
    {submenuSlot && createPortal(<div id={menuId} ref={panel} hidden={!open} tabIndex={-1}
      role={open ? 'menu' : undefined} aria-label={open ? label : undefined}
      data-workspace-action-submenu data-workspace-operation-menu={id} className="workspace-action-menu workspace-operation-submenu"
      onContextMenu={event => {
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        event.preventDefault()
        event.stopPropagation()
      }}
      onKeyDown={event => {
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        if (event.key === 'Escape' || event.key === 'ArrowLeft') {
          event.preventDefault()
          event.stopPropagation()
          back()
        } else if (event.key === 'Tab') {
          event.stopPropagation()
          workspaceMenu.close(true)
        } else if (navigateMenuItems(event.currentTarget, event.key)) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}>
      <button type="button" role="menuitem" tabIndex={-1} data-workspace-submenu-back className="workspace-menu-item workspace-submenu-back" onClick={back}>
        <ChevronLeft size={15} aria-hidden="true" /><span className="workspace-menu-label">返回操作分类</span>
      </button>
      {children}
    </div>, submenuSlot)}
  </>
}
