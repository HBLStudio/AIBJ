import { readOpenRecordsInNewTab } from './operationSettings'

export function isSafeAppPath(path: string) {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')
}

export function openAppTab(path: string) {
  const runtime = globalThis.window
  if (!runtime || !isSafeAppPath(path)) return false
  const opened = runtime.open(path, '_blank')
  if (opened) {
    opened.opener = null
    return true
  }
  runtime.location.assign(path)
  return false
}

export function openAppRecord(path: string, navigate: (to: string) => void, openInNewTab = readOpenRecordsInNewTab()) {
  if (!isSafeAppPath(path)) return false
  if (openInNewTab) return openAppTab(path)
  navigate(path)
  return false
}
