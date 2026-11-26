import { humanizeJobText } from '../../shared/job-labels'
import { isSafeSameOriginPath, safeExternalHttpUrl } from '../../shared/safe-url'

export type NotificationTone = { color: string; label: string; border: string; icon: 'success' | 'failure' | 'retry' | 'info' }

export function notificationTone(type: string): NotificationTone {
  if (type === 'sync.dead_letter') return { color: '#d94841', label: '需处理', border: '#f0c4ba', icon: 'failure' }
  if (type === 'sync.retrying') return { color: '#d9822b', label: '重试中', border: '#f0d6ad', icon: 'retry' }
  if (type === 'sync.retry_succeeded') return { color: '#087f68', label: '重试成功', border: '#bfe5d4', icon: 'success' }
  if (type.endsWith('.failure')) return { color: '#e76f51', label: '失败', border: '#f0c4ba', icon: 'failure' }
  if (type.endsWith('.success')) return { color: '#087f68', label: '成功', border: '#bfe5d4', icon: 'success' }
  return { color: '#5b6f68', label: '提醒', border: '#d7ddd5', icon: 'info' }
}

export function humanizeNotificationTitle(title: string) {
  return humanizeJobText(title)
}

export function humanizeNotificationBody(body: string) {
  return body.split(/\r?\n/).map(line => humanizeJobText(line)).join('\n')
}

export function notificationInAppPath(actionUrl: string | null | undefined) {
  if (!actionUrl) return null
  const trimmed = actionUrl.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed, typeof window === 'undefined' ? 'https://aibj.local' : window.location.origin)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.pathname === '/production-orders' || url.pathname.startsWith('/production-orders/') || url.pathname.startsWith('/quotes/') || url.pathname.startsWith('/labor-fee/') || url.pathname.startsWith('/supplier-contracts/')) return `${url.pathname}${url.search}`
  } catch {
    if (isSafeSameOriginPath(trimmed) && (trimmed.startsWith('/quotes/') || trimmed.startsWith('/labor-fee/') || trimmed.startsWith('/supplier-contracts/'))) return trimmed
  }
  return null
}

export function safeNotificationExternalUrl(actionUrl: string | null | undefined) {
  return safeExternalHttpUrl(actionUrl)
}
