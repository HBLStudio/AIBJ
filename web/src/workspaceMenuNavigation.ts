export function availableMenuItems(menu: Element) {
  return Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'))
    .filter(item => item.closest('[role="menu"]') === menu && item.getClientRects().length > 0)
}

export function focusMenuItem(item: HTMLElement) {
  item.focus({ preventScroll: true })
  item.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

export function navigateMenuItems(menu: Element, key: string) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return false
  const items = availableMenuItems(menu)
  const current = items.findIndex(item => item === document.activeElement)
  let index = 0
  if (key === 'End' || (key === 'ArrowUp' && current < 0)) index = items.length - 1
  else if (key === 'ArrowDown') index = (current + 1) % items.length
  else if (key === 'ArrowUp') index = (current - 1 + items.length) % items.length
  if (items[index]) focusMenuItem(items[index])
  return true
}
