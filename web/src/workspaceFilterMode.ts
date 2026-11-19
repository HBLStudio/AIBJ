import { useSyncExternalStore } from 'react'

export type WorkspaceFilterInteractionMode = 'header' | 'multidimensional'

const STORAGE_KEY = 'aibj.workspace.filter-interaction-mode.v1'
const listeners = new Set<() => void>()
let snapshot: WorkspaceFilterInteractionMode | undefined

export function parseWorkspaceFilterInteractionMode(value: unknown): WorkspaceFilterInteractionMode {
  return value === 'header' ? 'header' : 'multidimensional'
}

export function readWorkspaceFilterInteractionMode(): WorkspaceFilterInteractionMode {
  if (snapshot !== undefined) return snapshot
  try {
    snapshot = parseWorkspaceFilterInteractionMode(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    snapshot = 'multidimensional'
  }
  return snapshot
}

export function setWorkspaceFilterInteractionMode(mode: WorkspaceFilterInteractionMode) {
  snapshot = parseWorkspaceFilterInteractionMode(mode)
  try {
    window.localStorage.setItem(STORAGE_KEY, snapshot)
  } catch {
    // Keep this browser session's preference when storage is unavailable.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return
    snapshot = undefined
    for (const notify of listeners) notify()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useWorkspaceFilterInteractionMode() {
  const mode = useSyncExternalStore(subscribe, readWorkspaceFilterInteractionMode, () => 'multidimensional' as const)
  return [mode, setWorkspaceFilterInteractionMode] as const
}
