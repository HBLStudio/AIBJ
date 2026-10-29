import { useLayoutEffect, useState, type RefObject } from 'react'

export function useProductionColumnNavigation(viewport: RefObject<HTMLDivElement | null>, visibleFields: string[], showField: (field: string) => void) {
  const [pending, setPending] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!pending || !visibleFields.includes(pending)) return
    const scroller = viewport.current
    const headers = scroller?.querySelectorAll<HTMLElement>('thead th[data-workspace-column]')
    const target = [...(headers ?? [])].find((header) => header.dataset.workspaceColumn === pending)
    if (!scroller || !target) return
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
    target.tabIndex = -1
    target.focus({ preventScroll: true })
    setPending(null)
  }, [pending, viewport, visibleFields])
  return (field: string) => { showField(field); setPending(field) }
}
