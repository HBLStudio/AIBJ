type ReloadKeyEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'defaultPrevented'>

export function isUnsavedReloadShortcut(event: ReloadKeyEvent) {
  if (event.defaultPrevented || event.altKey || event.shiftKey) return false
  if (event.key === 'F5') return !event.ctrlKey && !event.metaKey
  return event.key.toLowerCase() === 'r' && (event.ctrlKey || event.metaKey)
}
