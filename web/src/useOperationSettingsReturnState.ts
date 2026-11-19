import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { sessionRecovery } from './sessionRecovery'

// Keep only the current SPA visit through operation settings. A full reload
// continues to use each workspace's existing reset / saved-view rules.
const returnStates = new Map<string, { generation: number; search: string; value: unknown }>()

export function useOperationSettingsReturnState<T>() {
  const { pathname, search } = useLocation()
  const generation = sessionRecovery.generation()
  const [initial] = useState<T | undefined>(() => {
    const saved = returnStates.get(pathname)
    return saved?.generation === generation && saved.search === search ? saved.value as T : undefined
  })
  const latest = useRef<T | undefined>(initial)
  useEffect(() => {
    const state = latest
    returnStates.delete(pathname)
    return () => {
      if (window.location.pathname === '/settings' && sessionRecovery.generation() === generation && state.current !== undefined) {
        returnStates.set(pathname, { generation, search, value: state.current })
      }
    }
  }, [pathname, search, generation])
  return [initial, latest] as const
}
