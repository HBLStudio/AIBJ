import { createContext, useContext, type MouseEvent, type KeyboardEvent } from 'react'

export type WorkspaceMenuAnchor = {
  x: number
  y: number
  anchorRect?: DOMRect
  align?: 'start' | 'end'
  element: HTMLElement
  row?: string
  rowSelected?: boolean
}

export type WorkspaceActionMenuMode = 'row-single' | 'row-batch' | 'list'

export const WorkspaceDropdownItemContext = createContext<(() => void) | null>(null)

export const WorkspaceActionMenuContext = createContext<{
  anchor: WorkspaceMenuAnchor | null
  expanded: boolean
  mode: WorkspaceActionMenuMode
  menuId: string
  rowSlot: HTMLElement | null
  listSlot: HTMLElement | null
  submenuSlot: HTMLElement | null
  activeSubmenuId: string | null
  setActiveSubmenu: (id: string | null) => void
  open: (anchor: WorkspaceMenuAnchor) => void
  close: (restoreFocus?: boolean) => void
} | null>(null)

export function isWorkspaceRowElementSelected(element: Element | null) {
  const row = element?.closest('tr')
  if (!row) return false
  if (row.getAttribute('data-selected') === 'true' || row.getAttribute('data-production-selected-row') === 'true') return true
  return Boolean(row.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked)
}

export function useWorkspaceActionMenu() {
  return useContext(WorkspaceActionMenuContext)
}

export function useWorkspaceTableMenu() {
  const menu = useWorkspaceActionMenu()
  const textControl = 'textarea,input:not([type="checkbox"]):not([data-production-input-sink]),select,[contenteditable="true"]'
  const triggerFor = (target: EventTarget) => target instanceof Element
    ? target.closest('tr')?.querySelector<HTMLButtonElement>('button[data-workspace-row-menu]')
    : undefined
  const show = (event: MouseEvent | KeyboardEvent, trigger: HTMLButtonElement, x: number, y: number) => {
    event.preventDefault()
    event.stopPropagation()
    menu?.open({ x, y, element: trigger, row: trigger.dataset.workspaceRowMenu, rowSelected: isWorkspaceRowElementSelected(trigger) })
  }
  return {
    onContextMenu: (event: MouseEvent) => {
      if (!menu || event.defaultPrevented || !(event.target instanceof Element) || !event.currentTarget.contains(event.target) || event.target.closest(textControl)) return
      const trigger = triggerFor(event.target)
      if (trigger) show(event, trigger, event.clientX, event.clientY)
      else if (!event.target.closest('thead') && menu.listSlot) {
        const listTrigger = event.currentTarget.closest('section')?.querySelector<HTMLElement>('[data-workspace-list-menu]')
        if (!listTrigger) return
        event.preventDefault()
        menu.open({ x: event.clientX, y: event.clientY, element: listTrigger })
      }
    },
    onKeyDownCapture: (event: KeyboardEvent) => {
      if (!menu || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return
      if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target) || event.target.closest(textControl)) return
      const trigger = triggerFor(event.target)
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      event.preventDefault()
      event.stopPropagation()
      menu.open({ x: rect.left, y: rect.bottom + 4, anchorRect: rect, align: 'start', element: trigger, row: trigger.dataset.workspaceRowMenu, rowSelected: isWorkspaceRowElementSelected(trigger) })
    },
  }
}
