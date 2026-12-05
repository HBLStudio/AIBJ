import { createContext, useContext, type MouseEvent, type KeyboardEvent } from 'react'

export type WorkspaceMenuAnchor = { x: number; y: number; element: HTMLElement; row?: string }

export const WorkspaceActionMenuContext = createContext<{
  anchor: WorkspaceMenuAnchor | null
  expanded: boolean
  menuId: string
  rowSlot: HTMLElement | null
  listSlot: HTMLElement | null
  open: (anchor: WorkspaceMenuAnchor) => void
  close: (restoreFocus?: boolean) => void
} | null>(null)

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
    menu?.open({ x, y, element: trigger, row: trigger.dataset.workspaceRowMenu })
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
      show(event, trigger, rect.left, rect.bottom)
    },
  }
}
