/** Browser scrollIntoView does not account for the table's sticky columns. */
export function revealProductionCell(cell: HTMLElement) {
  const scroller = cell.closest('table')?.parentElement
  if (!scroller || getComputedStyle(cell).position === 'sticky') return
  const viewport = scroller.getBoundingClientRect()
  const siblings = Array.from(cell.parentElement?.children ?? []).filter((node) => node !== cell && getComputedStyle(node).position === 'sticky')
  const left = Math.max(viewport.left + scroller.clientLeft, ...siblings.filter((node) => getComputedStyle(node).left !== 'auto').map((node) => node.getBoundingClientRect().right)) + 4
  const right = Math.min(viewport.left + scroller.clientLeft + scroller.clientWidth, ...siblings.filter((node) => getComputedStyle(node).right !== 'auto').map((node) => node.getBoundingClientRect().left)) - 4
  const rect = cell.getBoundingClientRect()
  if (right <= left) return
  scroller.scrollLeft += rect.width > right - left || rect.left < left ? rect.left - left : rect.right > right ? rect.right - right : 0
}
