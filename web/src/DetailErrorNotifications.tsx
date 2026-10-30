import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { useOperationNotify } from './OperationCenter'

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

export function DetailLoadRetry() {
  return <div className="rounded-lg border border-[#dce5e6] bg-white px-4 py-6 text-sm text-[#607078]">
    <button type="button" onClick={() => window.location.reload()} className="rounded-md border border-[#b9d8cf] px-3 py-2 text-[#087f68]">重新加载详情</button>
  </div>
}
