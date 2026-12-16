import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'

export function useProductionColumnNavigation(viewport: RefObject<HTMLDivElement | null>, visibleFields: string[], showField: (field: string) => void, recordIds: readonly string[]) {
  const [pending, setPending] = useState<{ field: string; recordId?: string } | null>(null)
  const requestFrame = useRef<number | null>(null)
  const flashing = useRef<HTMLElement[]>([])
  const clearFlash = useCallback(() => {
    if (requestFrame.current !== null) window.clearTimeout(requestFrame.current)
    requestFrame.current = null
    flashing.current.forEach((element) => element.classList.remove('production-column-navigation-flash'))
    flashing.current = []
  }, [])

  useLayoutEffect(() => {
    if (!pending || !visibleFields.includes(pending.field)) return
    const scroller = viewport.current
    const headers = scroller?.querySelectorAll<HTMLElement>('thead th[data-workspace-column]')
    const target = [...(headers ?? [])].find((header) => header.dataset.workspaceColumn === pending.field)
    if (!scroller || !target) return
    const row = pending.recordId ? [...scroller.querySelectorAll<HTMLElement>('tbody [data-production-record]')].find((item) => item.dataset.productionRecord === pending.recordId) : null
    const cellTarget = row ? [...row.querySelectorAll<HTMLElement>('[data-production-field]')].find((item) => item.dataset.productionField === pending.field) : null
    if (pending.recordId && !cellTarget) return
    const style = getComputedStyle(target)
    if (style.position !== 'sticky' || style.left === 'auto') {
      const box = scroller.getBoundingClientRect()
      const siblings = [...target.parentElement!.children].filter((node) => node !== target && getComputedStyle(node).position === 'sticky')
      const left = Math.max(box.left + scroller.clientLeft, ...siblings.filter((node) => getComputedStyle(node).left !== 'auto').map((node) => node.getBoundingClientRect().right)) + 4
      const right = Math.min(box.left + scroller.clientLeft + scroller.clientWidth, ...siblings.filter((node) => getComputedStyle(node).right !== 'auto').map((node) => node.getBoundingClientRect().left)) - 4
      const cell = target.getBoundingClientRect()
      const delta = cell.width > right - left || cell.left < left ? cell.left - left : cell.right > right ? cell.right - right : 0
      scroller.scrollLeft += delta
    }
    const focusTarget = cellTarget ?? target
    if (cellTarget) {
      const box = scroller.getBoundingClientRect()
      const rect = cellTarget.getBoundingClientRect()
      const top = Math.max(box.top, 80) + target.getBoundingClientRect().height
      const bottom = Math.min(box.bottom, window.innerHeight - 40)
      if (rect.top < top || rect.bottom > bottom) {
        if (scroller.scrollHeight > scroller.clientHeight + 1) scroller.scrollTop += rect.top - top
        else window.scrollBy({ top: rect.top - top, behavior: 'instant' })
      }
    }
    focusTarget.tabIndex = -1
    focusTarget.focus({ preventScroll: true })
    clearFlash()
    void target.offsetWidth
    const column = (target as HTMLTableCellElement).cellIndex
    const cells = [...scroller.querySelectorAll<HTMLTableRowElement>('tbody tr')].map(row => row.cells[column]).filter(cell => cell?.colSpan === 1)
    flashing.current = cellTarget ? [cellTarget] : [target, ...cells]
    flashing.current.forEach((element) => element.classList.add('production-column-navigation-flash'))
    requestFrame.current = window.setTimeout(clearFlash, 2050)
    setPending(null)
  }, [clearFlash, pending, recordIds, viewport, visibleFields])

  useLayoutEffect(() => () => clearFlash(), [clearFlash])
  return (field: string, recordId?: string) => { showField(field); setPending({ field, recordId }) }
}
