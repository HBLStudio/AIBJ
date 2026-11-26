import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { allNotificationsRead, singleNotificationReadCommitted, type NotificationReadResult, type NotificationReadSnapshot } from './notificationReconcile'
import { notificationInAppPath, safeNotificationExternalUrl } from './notificationCopy'

export type InboxNotification = {
  id: string; type: string; title: string; body: string; actionUrl: string | null
  readAt: string | null; createdAt: string; businessId?: string | null
  fields?: Array<{ label: string; value: string }>
}
type InboxPage = { notifications?: InboxNotification[]; unreadCount?: number; nextCursor?: string | null }

export function useNotificationInbox(drawerOpen: boolean) {
  const navigate = useNavigate()
  const [tab, setTab] = useState<'all' | 'unread'>('all')
  const [query, setQuery] = useState('')
  const [notifications, setNotifications] = useState<InboxNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [mutationBusy, setMutationBusy] = useState<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const cursorRef = useRef<string | null>(null)
  const loadedCountRef = useRef(0)
  const [hasMore, setHasMore] = useState(false)
  const params = useCallback(() => {
    const search = new URLSearchParams({ limit: '30' })
    if (tab === 'unread') search.set('unread', 'true')
    if (query.trim()) search.set('query', query.trim())
    return search
  }, [tab, query])

  const load = useCallback(async (reset = false) => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setLoadingMore(false)
    setLoading(true); setError(null); setMoreError(null)
    const targetCount = reset ? 30 : Math.max(30, loadedCountRef.current)
    if (reset) { loadedCountRef.current = 0; cursorRef.current = null; setHasMore(false); setNotifications([]) }
    try {
      const search = params()
      let payload: InboxPage
      const incoming: InboxNotification[] = []
      do {
        payload = await requestJson<InboxPage>('/api/notifications?' + search, { signal: controller.signal })
        if (controller.signal.aborted) return
        incoming.push(...(payload.notifications ?? []).filter(item => !incoming.some(previous => previous.id === item.id)))
        if (payload.nextCursor === search.get('cursor')) break
        if (payload.nextCursor) search.set('cursor', payload.nextCursor)
      } while (payload.nextCursor && incoming.length < targetCount)
      setNotifications(incoming)
      loadedCountRef.current = incoming.length
      setUnreadCount(payload.unreadCount ?? 0)
      cursorRef.current = payload.nextCursor ?? null
      setHasMore(Boolean(payload.nextCursor))
    } catch (reason) {
      if (!controller.signal.aborted) setError(readableApiError(reason, '通知加载失败'))
    } finally {
      if (controllerRef.current === controller) { controllerRef.current = null; setLoading(false) }
    }
  }, [params])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(true) }, query ? 250 : 0)
    return () => { window.clearTimeout(timer); controllerRef.current?.abort() }
  }, [load, query])

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') void load() }
    window.addEventListener('focus', refresh)
    window.addEventListener('aibj:notifications-changed', refresh)
    const timer = drawerOpen ? window.setInterval(refresh, 30_000) : null
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('aibj:notifications-changed', refresh)
      if (timer !== null) window.clearInterval(timer)
    }
  }, [load, drawerOpen])

  const loadMore = async () => {
    if (!cursorRef.current || controllerRef.current) return
    const controller = new AbortController()
    controllerRef.current = controller
    setLoadingMore(true); setMoreError(null)
    const search = params(); search.set('cursor', cursorRef.current)
    try {
      const payload = await requestJson<InboxPage>('/api/notifications?' + search, { signal: controller.signal })
      if (controller.signal.aborted) return
      setNotifications(current => {
        const next = [...current, ...(payload.notifications ?? []).filter(item => !current.some(previous => previous.id === item.id))]
        loadedCountRef.current = next.length
        return next
      })
      setUnreadCount(payload.unreadCount ?? 0)
      cursorRef.current = payload.nextCursor ?? null
      setHasMore(Boolean(payload.nextCursor))
    } catch (reason) {
      if (!controller.signal.aborted) setMoreError(readableApiError(reason, '更多通知加载失败，请重试'))
    } finally {
      if (controllerRef.current === controller) { controllerRef.current = null; setLoadingMore(false) }
    }
  }

  const markRead = async (notification: InboxNotification) => {
    if (notification.readAt) return true
    if (mutationBusy) return false
    setMutationError(null); setMutationBusy(notification.id)
    try {
      await runMutationWithReadReconciliation(
        () => requestJson(`/api/notifications/${encodeURIComponent(notification.id)}/read`, { method: 'POST' }),
        () => requestJson<NotificationReadResult>(`/api/notifications/${encodeURIComponent(notification.id)}`),
        result => singleNotificationReadCommitted(result, notification.id))
      setNotifications(current => current.map(item => item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item))
      setUnreadCount(current => Math.max(0, current - 1))
      return true
    } catch (reason) {
      setMutationError(readableApiError(reason, '通知状态保存失败，请稍后重试'))
      return false
    } finally { setMutationBusy(null) }
  }
  const markAllRead = async () => {
    if (!unreadCount || mutationBusy) return
    setMutationError(null); setMutationBusy('all')
    try {
      await runMutationWithReadReconciliation(
        () => requestJson('/api/notifications/read-all', { method: 'POST' }),
        () => requestJson<NotificationReadSnapshot>('/api/notifications?limit=50'), allNotificationsRead)
      setNotifications(current => current.map(item => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })))
      setUnreadCount(0)
    } catch (reason) { setMutationError(readableApiError(reason, '通知状态保存失败，请稍后重试')) }
    finally { setMutationBusy(null) }
  }
  const openNotification = async (notification: InboxNotification, onNavigateAway?: () => void) => {
    if (!await markRead(notification)) return
    const path = notificationInAppPath(notification.actionUrl)
    if (path) {
      onNavigateAway?.()
      navigate(path, { state: { notificationId: notification.id } })
    } else {
      const externalUrl = safeNotificationExternalUrl(notification.actionUrl)
      if (externalUrl) window.location.href = externalUrl
    }
  }
  return { tab, setTab, query, setQuery, notifications, unreadCount, loading, loadingMore, hasMore, error, moreError,
    mutationError, mutationBusy, visibleNotifications: tab === 'unread' ? notifications.filter(item => !item.readAt) : notifications,
    load: () => load(), loadMore, markAllRead, openNotification }
}
