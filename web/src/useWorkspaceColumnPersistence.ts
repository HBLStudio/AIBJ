import { useEffect, useMemo } from 'react'

export function createDebouncedPreferenceWriter(write: (value: string) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: string | undefined
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (pending === undefined) return
    const value = pending
    pending = undefined
    try { write(value) } catch { /* Preferences remain usable without persistent storage. */ }
  }
  return {
    schedule(value: string) {
      clearTimeout(timer)
      pending = value
      timer = setTimeout(flush, 250)
    },
    flush,
  }
}

export function useWorkspaceColumnPersistence(key: string, order: string[], visible: string[]) {
  const writer = useMemo(() => createDebouncedPreferenceWriter((value) => localStorage.setItem(key, value)), [key])
  useEffect(() => {
    writer.schedule(JSON.stringify({ order, hidden: order.filter((id) => !visible.includes(id)) }))
  }, [order, visible, writer])
  useEffect(() => {
    window.addEventListener('pagehide', writer.flush)
    return () => {
      window.removeEventListener('pagehide', writer.flush)
      writer.flush()
    }
  }, [writer])
}
