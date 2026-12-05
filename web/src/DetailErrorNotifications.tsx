import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { CircleAlert, RefreshCw } from 'lucide-react'
import { useOperationNotify } from './OperationCenter'
import { UiButton } from './UiButton'

const DetailErrorContext = createContext(false)

export function useDetailErrorScope() {
  return useContext(DetailErrorContext)
}

export function DetailErrorNotifications({ children }: { children: ReactNode }) {
  return <DetailErrorContext.Provider value={true}>{children}</DetailErrorContext.Provider>
}

// Shared pickers and comments keep their existing behavior outside detail pages.
export function useDetailErrorNotification(error: string | null | undefined, title: string, force = false) {
  const enabled = useDetailErrorScope() || force
  const notify = useOperationNotify()
  const notifyRef = useRef(notify)
  notifyRef.current = notify
  useEffect(() => {
    if (enabled && error) notifyRef.current('failure', title, error)
  }, [enabled, error, title])
  return enabled
}

export function DetailLoadRetry({ message = '详情暂时无法读取，请稍后重试。', onRetry }: { message?: string; onRetry?: () => void } = {}) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-danger-border bg-danger-surface px-4 py-4 text-sm text-danger">
    <div className="flex min-w-0 flex-1 items-start gap-2.5">
      <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="min-w-0">
        <p className="font-medium">{message}</p>
        <p className="mt-0.5 text-xs text-danger/85">若网络波动或登录态刚恢复，点击重新加载即可重新获取详情。</p>
      </div>
    </div>
    <UiButton icon={RefreshCw} onClick={() => { if (onRetry) onRetry(); else window.location.reload() }}>重新加载详情</UiButton>
  </div>
}
