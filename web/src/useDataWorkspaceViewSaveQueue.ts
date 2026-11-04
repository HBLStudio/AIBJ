import { useCallback, useEffect, useRef } from 'react'
import { requestJson } from './apiClient'
import { cloneDataWorkspaceViewState, type DataWorkspaceViewState } from './dataWorkspaceViewStore'

type PendingSave = { category: string; viewId: string; state: DataWorkspaceViewState }
const PERSIST_DEBOUNCE_MS = 400

export function useDataWorkspaceViewSaveQueue(category: string | null, onError: (message: string | null) => void) {
  const pendingRef = useRef(new Map<string, PendingSave>())
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const runningRef = useRef<Promise<void> | null>(null)
  const flushAgainRef = useRef(false)
  const categoryRef = useRef(category)
  const onErrorRef = useRef(onError)
  const mountedRef = useRef(true)
  categoryRef.current = category
  onErrorRef.current = onError

  const flush = useCallback(function flush(): Promise<void> {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = null
    if (runningRef.current) {
      flushAgainRef.current = true
      return runningRef.current
    }
    const batch = [...pendingRef.current.entries()]
    for (const [key] of batch) pendingRef.current.delete(key)
    const running = (async () => {
      for (const [key, save] of batch) {
        try {
          await requestJson(`/api/data/tables/${encodeURIComponent(save.category)}/views/${encodeURIComponent(save.viewId)}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ state: save.state }),
            keepalive: true,
          })
          if (mountedRef.current && categoryRef.current === save.category
            && ![...pendingRef.current.values()].some((item) => item.category === save.category)) {
            onErrorRef.current(null)
          }
        } catch {
          // A newer edit takes precedence over a failed older request.
          if (!pendingRef.current.has(key)) pendingRef.current.set(key, save)
          if (mountedRef.current && categoryRef.current === save.category) {
            onErrorRef.current('视图设置保存失败，当前调整已保留在本机，请重试。')
          }
        }
      }
    })()
    runningRef.current = running
    void running.finally(() => {
      runningRef.current = null
      if (flushAgainRef.current) {
        flushAgainRef.current = false
        void flush()
      }
    })
    return running
  }, [])

  const enqueue = useCallback((save: PendingSave) => {
    pendingRef.current.set(`${save.category}\0${save.viewId}`, { ...save, state: cloneDataWorkspaceViewState(save.state) })
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => { void flush() }, PERSIST_DEBOUNCE_MS)
  }, [flush])

  useEffect(() => {
    mountedRef.current = true
    const pending = pendingRef.current
    const leave = () => { if (pending.size > 0) void flush() }
    window.addEventListener('pagehide', leave)
    return () => {
      mountedRef.current = false
      window.removeEventListener('pagehide', leave)
      // Flush queued changes when leaving the workspace instead of discarding them.
      if (pending.size > 0) void flush()
    }
  }, [flush])

  return { enqueue, flush }
}
