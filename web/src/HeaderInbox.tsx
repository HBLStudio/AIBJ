import { useCallback, useEffect, useState } from 'react'
import { Bell, CheckCheck } from 'lucide-react'
import { HeaderCenterDrawer } from './HeaderCenterDrawer'
import { NotificationPanel, useNotificationInbox } from './NotificationCenter'
import { useOperations } from './OperationCenter'
import { OperationAttentionStrip } from './OperationProgressPanel'
import { inboxAttentionOperations, OPEN_INBOX_EVENT } from './operationCopy'

export function HeaderInbox({ open, onOpenChange }: { open?: boolean; onOpenChange?: (open: boolean) => void } = {}) {
  const operations = useOperations()
  const [internalOpen, setInternalOpen] = useState(false)
  const visible = open ?? internalOpen
  const setVisible = useCallback((value: boolean) => { setInternalOpen(value); onOpenChange?.(value) }, [onOpenChange])
  const inbox = useNotificationInbox(visible)
  const attention = inboxAttentionOperations(operations)
  const running = attention.filter((item) => item.status === 'running').length
  const failures = attention.filter((item) => item.status === 'failure').length
  const unreadCount = inbox.unreadCount

  useEffect(() => {
    const openInbox = () => setVisible(true)
    window.addEventListener(OPEN_INBOX_EVENT, openInbox)
    return () => window.removeEventListener(OPEN_INBOX_EVENT, openInbox)
  }, [setVisible])

  const close = useCallback(() => setVisible(false), [setVisible])
  const badge = unreadCount > 0
    ? { label: `${unreadCount} 条未读通知`, value: unreadCount > 99 ? '99+' : String(unreadCount), className: 'bg-[#e76f51]' }
    : running > 0
      ? { label: `${running} 个操作进行中`, value: running > 9 ? '9+' : String(running), className: 'bg-[#087f68]' }
      : failures > 0
        ? { label: `${failures} 条失败待处理`, value: failures > 9 ? '9+' : String(failures), className: 'bg-[#d94841]' }
        : null
  const subtitle = unreadCount
    ? `${unreadCount} 条未读`
    : running
      ? `${running} 个操作进行中`
      : failures
        ? `${failures} 条失败待处理`
        : '全部已读'

  return <div data-header-popover className="relative">
    <button type="button" aria-label="通知" aria-expanded={visible} title="通知" onClick={() => setVisible(!visible)} className="relative grid size-10 place-items-center rounded-lg border border-[#d7ddd5] bg-white text-[#52605a] hover:border-[#8fbcb0] hover:text-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8fbcb0]">
      <Bell size={18} className={running ? 'animate-pulse' : undefined} />
      {badge ? <span aria-label={badge.label} className={`absolute right-1.5 top-1.5 min-w-4 rounded-full px-1 text-center text-[9px] font-bold leading-4 text-white ${badge.className}`}>{badge.value}</span> : null}
    </button>
    <HeaderCenterDrawer
      open={visible}
      ariaLabel="通知"
      title="通知"
      subtitle={subtitle}
      onClose={close}
      headerRight={<button type="button" onClick={() => { void inbox.markAllRead() }} disabled={!unreadCount || inbox.mutationBusy !== null} className="inline-flex h-9 items-center gap-1 rounded-md px-2 text-xs font-semibold text-[#087f68] hover:bg-[#edf6ef] disabled:cursor-not-allowed disabled:text-[#aab6b0]"><CheckCheck size={14} />全部已读</button>}
    >
      <OperationAttentionStrip operations={operations} active={visible} onNavigateAway={close} />
      <NotificationPanel inbox={inbox} onNavigateAway={close} />
    </HeaderCenterDrawer>
  </div>
}
