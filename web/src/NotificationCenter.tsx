import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Bell, CheckCircle2, CircleAlert, Clock3, ExternalLink } from 'lucide-react'
import { LoadingStatus } from './LoadingStatus'
import { formatBeijingDateTime } from './dateTime'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { allNotificationsRead, singleNotificationReadCommitted, type NotificationReadResult, type NotificationReadSnapshot } from './notificationReconcile'
import { humanizeNotificationBody, humanizeNotificationTitle, notificationInAppPath, notificationTone } from './notificationCopy'

type Notification = {
  id: string
  type: string
  title: string
  body: string
  actionUrl: string | null
  readAt: string | null
  createdAt: string
}

type NotificationTab = 'all' | 'unread'

function formatNotificationTime(value: string) {
  return formatBeijingDateTime(value)
}

function NotificationIcon({ type }: { type: string }) {
  const tone = notificationTone(type)
  if (tone.icon === 'success') return <CheckCircle2 size={18} style={{ color: tone.color }} aria-hidden="true" />
  if (tone.icon === 'failure') return <CircleAlert size={18} style={{ color: tone.color }} aria-hidden="true" />
  if (tone.icon === 'retry') return <Clock3 size={18} style={{ color: tone.color }} aria-hidden="true" />
  return <Bell size={18} style={{ color: tone.color }} aria-hidden="true" />
}

export function useNotificationInbox(drawerOpen: boolean) {
  const navigate = useNavigate()
  const [tab, setTab] = useState<NotificationTab>('all')
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [mutationBusy, setMutationBusy] = useState<string | 'all' | null>(null)
  const loadControllerRef = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    setLoading(true)
    setError(null)
    setMutationError(null)
    try {
      const payload = await requestJson<{ notifications?: Notification[]; unreadCount?: number }>('/api/notifications?limit=30', { signal: controller.signal })
      if (controller.signal.aborted) return
      setNotifications(payload.notifications ?? [])
      setUnreadCount(payload.unreadCount ?? 0)
    } catch (reason) {
      if (controller.signal.aborted) return
      setError(readableApiError(reason, '通知加载失败'))
    } finally {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => () => loadControllerRef.current?.abort(), [])
  useEffect(() => {
    void load()
    const refresh = () => { if (document.visibilityState === 'visible') void load() }
    const onChanged = () => { void load() }
    window.addEventListener('focus', refresh)
    window.addEventListener('aibj:notifications-changed', onChanged)
    if (!drawerOpen) return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('aibj:notifications-changed', onChanged)
    }
    const timer = window.setInterval(refresh, 30_000)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('aibj:notifications-changed', onChanged)
    }
  }, [load, drawerOpen])

  const markRead = async (notification: Notification) => {
    if (notification.readAt) return true
    if (mutationBusy) return false
    setMutationError(null)
    setMutationBusy(notification.id)
    try {
      await runMutationWithReadReconciliation(
        () => requestJson(`/api/notifications/${encodeURIComponent(notification.id)}/read`, { method: 'POST' }),
        () => requestJson<NotificationReadResult>(`/api/notifications/${encodeURIComponent(notification.id)}`),
        (result) => singleNotificationReadCommitted(result, notification.id),
      )
    } catch (reason) {
      setMutationError(readableApiError(reason, '通知状态保存失败，请稍后重试'))
      setMutationBusy(null)
      return false
    }
    setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item))
    setUnreadCount((current) => Math.max(0, current - 1))
    setMutationBusy(null)
    return true
  }

  const markAllRead = async () => {
    if (!unreadCount || mutationBusy) return
    setMutationError(null)
    setMutationBusy('all')
    try {
      await runMutationWithReadReconciliation(
        () => requestJson('/api/notifications/read-all', { method: 'POST' }),
        () => requestJson<NotificationReadSnapshot>('/api/notifications?limit=50'),
        allNotificationsRead,
      )
    } catch (reason) {
      setMutationError(readableApiError(reason, '通知状态保存失败，请稍后重试'))
      setMutationBusy(null)
      return
    }
    setNotifications((current) => current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })))
    setUnreadCount(0)
    setMutationBusy(null)
  }

  const visibleNotifications = useMemo(() => tab === 'unread' ? notifications.filter((item) => !item.readAt) : notifications, [notifications, tab])

  const openNotification = async (notification: Notification, onNavigateAway?: () => void) => {
    const ok = await markRead(notification)
    if (!ok) return
    const path = notificationInAppPath(notification.actionUrl)
    if (path) {
      onNavigateAway?.()
      navigate(path)
      return
    }
    if (notification.actionUrl) window.location.href = notification.actionUrl
  }

  return {
    tab,
    setTab,
    notifications,
    unreadCount,
    loading,
    error,
    mutationError,
    mutationBusy,
    visibleNotifications,
    load,
    markAllRead,
    openNotification,
  }
}

export function NotificationPanel({
  inbox,
  onNavigateAway,
}: {
  inbox: ReturnType<typeof useNotificationInbox>
  onNavigateAway: () => void
}) {
  const { tab, setTab, notifications, loading, error, mutationError, mutationBusy, visibleNotifications, load, openNotification } = inbox

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="border-b border-[#e7ece8] px-5 py-3" role="tablist" aria-label="通知筛选">
      <div className="flex gap-1.5">
        {([{ id: 'all', label: '全部' }, { id: 'unread', label: '未读' }] as const).map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} className={`min-w-14 rounded-md px-2.5 py-1.5 text-sm ${tab === item.id ? 'border border-[#bfe5d4] bg-[#edf6ef] font-semibold text-[#087f68]' : 'border border-transparent text-[#607078] hover:bg-[#f4f6f2] hover:text-[#2a3c45]'}`}>{item.label}</button>)}
      </div>
    </div>
    {mutationError && <p role="alert" className="border-b border-[#f4d3cb] bg-[#fff7f5] px-5 py-2 text-xs leading-5 text-[#a94a36]">{mutationError}</p>}
    <div className="min-h-0 flex-1 overflow-y-auto">
      {loading && <div className="flex items-center justify-center gap-2 px-5 py-16 text-sm text-muted"><LoadingStatus>正在加载通知...</LoadingStatus></div>}
      {!loading && error && <div className="px-5 py-16 text-center text-sm text-[#a94a36]">{error}<button type="button" onClick={() => void load()} className="ml-2 font-semibold underline">重试</button></div>}
      {!loading && !error && !visibleNotifications.length && <div className="px-5 py-16 text-center text-sm text-[#607078]">{tab === 'unread' && notifications.length ? '没有未读通知' : '暂无通知'}</div>}
      {!loading && !error && visibleNotifications.map((notification) => {
        const tone = notificationTone(notification.type)
        const title = humanizeNotificationTitle(notification.title)
        const body = humanizeNotificationBody(notification.body)
        return <article key={notification.id} className={`border-b border-[#eef2ef] border-l-4 last:border-b-0 ${notification.readAt ? 'border-l-transparent bg-white' : 'bg-[#f4fbf8]'}`} style={{ borderLeftColor: notification.readAt ? 'transparent' : tone.color }}>
          <button type="button" disabled={mutationBusy !== null} onClick={() => { void openNotification(notification, onNavigateAway) }} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 px-5 py-4 text-left disabled:cursor-wait">
            <NotificationIcon type={notification.type} />
            <span className="min-w-0">
              <span className="flex items-start justify-between gap-3">
                <h3 className={`text-sm ${notification.readAt ? 'font-medium text-[#52605a]' : 'font-semibold text-[#2a3c45]'}`}>{title}</h3>
              </span>
              {body ? <span className="mt-1 block text-xs leading-5 text-[#607078]">{body}</span> : null}
              <time className="mt-2 block text-[11px] text-[#607078]">{formatNotificationTime(notification.createdAt)}</time>
            </span>
            {notification.actionUrl ? <ExternalLink size={14} className="mt-1 shrink-0 text-[#8a979d]" /> : <span className="size-3.5" />}
          </button>
        </article>
      })}
    </div>
  </div>
}
