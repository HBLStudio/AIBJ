import { Bell, CheckCircle2, CircleAlert, Clock3, ExternalLink, Search } from 'lucide-react'
import { LoadingStatus } from './LoadingStatus'
import { formatBeijingDateTime } from './dateTime'
import { humanizeNotificationBody, humanizeNotificationTitle, notificationTone } from './notificationCopy'
import { useNotificationInbox } from './useNotificationInbox'
export { useNotificationInbox } from './useNotificationInbox'

function NotificationIcon({ type }: { type: string }) {
  const tone = notificationTone(type)
  if (tone.icon === 'success') return <CheckCircle2 size={18} style={{ color: tone.color }} aria-hidden="true" />
  if (tone.icon === 'failure') return <CircleAlert size={18} style={{ color: tone.color }} aria-hidden="true" />
  if (tone.icon === 'retry') return <Clock3 size={18} style={{ color: tone.color }} aria-hidden="true" />
  return <Bell size={18} style={{ color: tone.color }} aria-hidden="true" />
}

export function NotificationPanel({
  inbox,
  onNavigateAway,
}: {
  inbox: ReturnType<typeof useNotificationInbox>
  onNavigateAway: () => void
}) {
  const { tab, setTab, query, setQuery, loading, loadingMore, hasMore, error, moreError, mutationError, mutationBusy, visibleNotifications, load, loadMore, openNotification } = inbox

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="border-b border-border px-5 py-3" role="tablist" aria-label="通知筛选">
      <div className="flex gap-1.5">
        {([{ id: 'all', label: '全部' }, { id: 'unread', label: '未读' }] as const).map((item, idx, list) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const next = list[(idx + (event.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length]!
          setTab(next.id)
          const tabs = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
          tabs?.[(idx + (event.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length]?.focus()
        }} onClick={() => setTab(item.id)} className={`min-w-14 rounded-control px-2.5 py-1.5 text-sm transition-colors ${tab === item.id ? 'border border-border-strong bg-brand-surface font-semibold text-brand' : 'border border-transparent text-muted hover:bg-surface-muted hover:text-ink'}`}>{item.label}</button>)}
      </div>
    </div>
    <label className="mx-5 my-3 flex min-w-0 items-center gap-2 rounded-control border border-border bg-surface px-3 py-2 text-muted transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-surface-hover">
      <Search size={16} aria-hidden="true" /><span className="sr-only">搜索通知</span>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索单号或通知内容" className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none" />
    </label>
    {mutationError && <p role="alert" className="border-b border-[#f4d3cb] bg-[#fff7f5] px-5 py-2 text-xs leading-5 text-[#a94a36]">{mutationError}</p>}
    <div className="min-h-0 flex-1 overflow-y-auto">
      {loading && <div className="flex items-center justify-center gap-2 px-5 py-16 text-sm text-muted"><LoadingStatus>正在加载通知...</LoadingStatus></div>}
      {!loading && error && <div className="px-5 py-16 text-center text-sm text-[#a94a36]">{error}<button type="button" onClick={() => void load()} className="ml-2 font-semibold underline">重试</button></div>}
      {!loading && !error && !visibleNotifications.length && <div className="px-5 py-16 text-center text-sm text-[#607078]">{query.trim() ? '没有匹配的通知' : tab === 'unread' ? '没有未读通知' : '暂无通知'}</div>}
      {!loading && !error && visibleNotifications.map((notification) => {
        const tone = notificationTone(notification.type)
        const title = humanizeNotificationTitle(notification.title, notification.type)
        const body = humanizeNotificationBody(notification.body, notification.type)
        return <article key={notification.id} className={`border-b border-[#eef2ef] border-l-4 last:border-b-0 ${notification.readAt ? 'border-l-transparent bg-surface' : 'bg-brand-surface/70'}`} style={{ borderLeftColor: notification.readAt ? 'transparent' : tone.color }}>
          <button type="button" disabled={mutationBusy !== null} onClick={() => { void openNotification(notification, onNavigateAway) }} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 px-5 py-4 text-left transition-colors hover:bg-surface-muted/80 disabled:cursor-wait">
            <NotificationIcon type={notification.type} />
            <span className="min-w-0">
              <span className="flex items-start justify-between gap-3">
                <span className={`text-sm ${notification.readAt ? 'font-medium text-[#52605a]' : 'font-semibold text-[#2a3c45]'}`}>{title}</span>
              </span>
              {notification.businessId && <span className="mt-1 block break-all text-xs font-medium text-ink">{notification.businessId}</span>}
              {!!notification.fields?.length && <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">{notification.fields.map(field => <span key={field.label} className="break-all">{field.label}：{field.value}</span>)}</span>}
              {body ? <span className="mt-1 block whitespace-pre-wrap break-words text-xs leading-5 text-[#607078]">{body}</span> : null}
              <time className="mt-2 block text-[11px] text-[#607078]">{formatBeijingDateTime(notification.createdAt)}</time>
            </span>
            {notification.actionUrl ? <ExternalLink size={14} className="mt-1 shrink-0 text-[#8a979d]" /> : <span className="size-3.5" />}
          </button>
        </article>
      })}
      {moreError && <p role="alert" className="px-5 py-2 text-xs text-danger">{moreError}</p>}
      {!loading && !error && hasMore && <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="min-h-11 w-full px-5 py-3 text-sm font-medium text-brand disabled:opacity-50">{loadingMore ? '正在加载…' : moreError ? '重试加载更多' : '加载更多'}</button>}
    </div>
  </div>
}
