import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Ban, ChevronDown, Copy, Ellipsis, FileOutput, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react'
import { UiButton } from './UiButton'
import { popupMenuStyle } from './popupMenuPosition'
import { WorkspaceDropdownItemContext, useWorkspaceActionMenu } from './workspaceActionMenuContext'
import { WorkspaceContextSubmenu } from './WorkspaceContextSubmenu'
import { availableMenuItems, focusMenuItem, navigateMenuItems } from './workspaceMenuNavigation'

const categories = [
  { id: 'submit', label: '提交', icon: Send, variant: 'primary' },
  { id: 'export', label: '导出', icon: FileOutput, variant: 'secondary', color: 'border-[#cbdaf0]! bg-[#f4f8ff]! text-[#285584]!' },
  { id: 'edit', label: '修改', icon: Pencil, variant: 'warning', color: 'bg-warning-surface!' },
  { id: 'copy', label: '复制', icon: Copy, variant: 'secondary', color: 'border-[#dcd2ec]! bg-[#f9f5ff]! text-[#644681]!' },
  { id: 'sendBack', label: '退回', icon: RotateCcw, variant: 'warning', color: 'bg-warning-surface!' },
  { id: 'delete', label: '删除', icon: Trash2, variant: 'danger', color: 'bg-danger-surface!' },
  { id: 'void', label: '作废', icon: Ban, variant: 'danger', color: 'bg-danger-surface!' },
  { id: 'other', label: '其他', icon: Ellipsis, variant: 'secondary' },
] as const

type Category = typeof categories[number]
type Groups = Partial<Record<Category['id'], ReactNode>>

export function WorkspaceOperationDropdowns({ groups }: { groups: Groups }) {
  const menu = useWorkspaceActionMenu()
  const [active, setActive] = useState<Category['id'] | null>(null)
  return categories.map(category => {
    const actions = groups[category.id]
    if (!actions) return null
    if (menu) return <WorkspaceContextSubmenu key={category.id} category={category} workspaceMenu={menu}>{actions}</WorkspaceContextSubmenu>
    return <CategoryDropdown
      key={category.id}
      category={category}
      open={active === category.id}
      setOpen={open => setActive(current => {
        if (open) return category.id
        return current === category.id ? null : current
      })}
    >{actions}</CategoryDropdown>
  })
}

function CategoryDropdown({ category, open, setOpen, children }: { category: Category; open: boolean; setOpen: (value: boolean) => void; children: ReactNode }) {
  const menuId = useId()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const closeRef = useRef(setOpen)
  closeRef.current = setOpen
  const { id, label, icon: Icon, variant } = category
  const close = () => {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return
    const button = trigger.current
    const popup = panel.current
    const position = () => {
      const rect = button.getBoundingClientRect()
      const { clientWidth, clientHeight } = document.documentElement
      if (rect.bottom <= 0 || rect.top >= clientHeight || rect.right <= 0 || rect.left >= clientWidth) {
        closeRef.current(false)
        return
      }
      const width = Math.min(288, clientWidth - 16)
      const style = popupMenuStyle(rect, width, Math.min(popup.scrollHeight + 2, 360))
      popup.style.left = style.left + 'px'
      popup.style.top = style.top === undefined ? 'auto' : style.top + 'px'
      popup.style.bottom = style.bottom === undefined ? 'auto' : style.bottom + 'px'
      popup.style.width = width + 'px'
      popup.style.maxHeight = style.maxHeight + 'px'
    }
    position()
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !button.contains(event.target) && !popup.contains(event.target)) closeRef.current(false)
    }
    const scroll = (event: Event) => {
      if (event.target instanceof Node && !popup.contains(event.target)) position()
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', scroll, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [open])

  const focusItem = (last: boolean) => requestAnimationFrame(() => {
    const popup = panel.current
    if (!popup?.getClientRects().length) return
    const items = availableMenuItems(popup)
    focusMenuItem(items[last ? items.length - 1 : 0] ?? popup)
  })
  return <>
    <UiButton ref={trigger} data-workspace-operation-category={id} size="sm" icon={Icon} variant={variant}
      className={'shrink-0 whitespace-nowrap ' + ('color' in category ? category.color : '')}
      aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => { setOpen(!open); if (!open) focusItem(false) }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) { event.stopPropagation(); close() }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault(); setOpen(true); focusItem(event.key === 'ArrowUp')
      }}>{label}<ChevronDown size={13} aria-hidden="true" className={'shrink-0 transition-transform ' + (open ? 'rotate-180' : '')} /></UiButton>
    {typeof document !== 'undefined' && createPortal(<div id={menuId} ref={panel} role={open ? 'menu' : undefined} aria-label={open ? label : undefined} tabIndex={-1} hidden={!open}
      data-workspace-operation-menu={id} className="ui-menu workspace-action-menu min-w-0!" onKeyDown={event => {
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.stopPropagation()
          if (event.key === 'Escape') event.preventDefault()
          close()
        } else if (navigateMenuItems(event.currentTarget, event.key)) {
          event.preventDefault()
        }
      }}>
      <WorkspaceDropdownItemContext.Provider value={close}>{children}</WorkspaceDropdownItemContext.Provider>
    </div>, document.body)}
  </>
}
