import { useEffect, useState } from 'react'

export type WorkspaceFilterInteractionMode = 'header' | 'multidimensional'

const STORAGE_KEY = 'aibj.workspace.filter-interaction-mode.v1'

export function parseWorkspaceFilterInteractionMode(value: unknown): WorkspaceFilterInteractionMode {
  return value === 'header' ? 'header' : 'multidimensional'
}

export function readWorkspaceFilterInteractionMode(): WorkspaceFilterInteractionMode {
  try {
    return parseWorkspaceFilterInteractionMode(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return 'multidimensional'
  }
}

export function useWorkspaceFilterInteractionMode() {
  const [mode, setMode] = useState<WorkspaceFilterInteractionMode>(() => readWorkspaceFilterInteractionMode())

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, mode)
    } catch {
      // The preference remains available for the current page when storage is unavailable.
    }
  }, [mode])

  return [mode, setMode] as const
}
