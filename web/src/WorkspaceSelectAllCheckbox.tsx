import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { readableApiError } from './errorMessages'
import { loadWorkspaceSelection, type WorkspaceSelectionProgress } from './loadWorkspaceSelection'
import {
  selectWorkspacePageIds,
  workspaceHeaderCheckboxClass,
  workspaceHeaderCheckboxName,
  workspaceHeaderSelectAction,
  workspaceHeaderSelectLabel,
  workspaceHeaderSelectSnapshot,
  workspaceSelectionCountText,
  type WorkspaceHeaderSelectSnapshot,
} from './workspaceListSelection'

function SelectAllMark({ state }: { state: WorkspaceHeaderSelectSnapshot['state'] }) {
  if (state === 'all') {
    return (
      <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true">
        <path d="M4.2 8.3 6.6 10.6 11.8 5.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  if (state === 'page') return <span className="block size-2 rounded-[2px] bg-[#087f68]" />
  if (state === 'mixed') return <span className="block h-0.5 w-2.5 rounded-full bg-[#087f68]" />
  return null
}

export function WorkspaceSelectAllCheckbox({
  snapshot,
  noun,
  total,
  busy = false,
  disabled = false,
  workspace,
  checkboxName,
  onToggle,
}: {
  snapshot: WorkspaceHeaderSelectSnapshot
  noun: string
  total: number
  busy?: boolean
  disabled?: boolean
  workspace: 'quote' | 'labor' | 'contract' | 'production'
  checkboxName: string
  onToggle: () => void
}) {
  const label = workspaceHeaderSelectLabel(noun, snapshot, total)
  const name = workspaceHeaderCheckboxName(checkboxName, snapshot)
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={snapshot.state === 'mixed' ? 'mixed' : snapshot.state === 'none' ? false : true}
      aria-label={name}
      aria-busy={busy || undefined}
      title={label}
      data-workspace-select-all={workspace}
      data-select-state={snapshot.state}
      disabled={disabled || busy}
      onClick={() => { if (!disabled && !busy) onToggle() }}
      className={workspaceHeaderCheckboxClass(snapshot.state)}
    >
      <SelectAllMark state={snapshot.state} />
    </button>
  )
}

export function WorkspaceSelectionStatus({
  snapshot,
  extra,
  progress,
  onClear,
}: {
  snapshot: WorkspaceHeaderSelectSnapshot
  extra?: string
  progress?: WorkspaceSelectionProgress | null
  onClear: () => void
}) {
  if (snapshot.selectedCount <= 0 && !progress) return null
  return (
    <span className="inline-flex items-center gap-2 text-xs text-[#607078]">
      <span role={progress ? 'status' : undefined}>{progress ? `正在全选 ${progress.loaded} / ${progress.total} 条…` : `${workspaceSelectionCountText(snapshot)}${extra ?? ''}`}</span>
      <button type="button" onClick={onClear} className="font-medium text-[#087f68] hover:underline">取消选择</button>
    </span>
  )
}

export function useWorkspaceHeaderSelection({
  pageIds,
  selectedIds,
  total,
  idsUrl,
  resetKey,
  setSelectedIds,
  onError,
  onRequestError,
}: {
  pageIds: string[]
  selectedIds: Set<string>
  total: number
  idsUrl: string
  resetKey?: number
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>
  onError: (message: string) => void
  /** Return true when the workspace handled the structured failure. */
  onRequestError?: (reason: unknown) => boolean
}) {
  const snapshot = workspaceHeaderSelectSnapshot({ pageIds, selectedIds, total })
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<WorkspaceSelectionProgress | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const latest = useRef({ snapshot, pageIds, total, idsUrl, resetKey, onError, onRequestError })
  latest.current = { snapshot, pageIds, total, idsUrl, resetKey, onError, onRequestError }
  useEffect(() => {
    abortRef.current?.abort()
    return () => { abortRef.current?.abort() }
  }, [idsUrl, resetKey])

  const cycle = useCallback(async () => {
    const current = latest.current
    if (busy) return
    const action = workspaceHeaderSelectAction(current.snapshot, { pageCount: current.pageIds.length, total: current.total })
    if (action === 'clear') {
      abortRef.current?.abort()
      setSelectedIds(new Set())
      return
    }
    if (action === 'select-page' || current.total <= current.pageIds.length) {
      setSelectedIds((ids) => selectWorkspacePageIds(ids, current.pageIds))
      return
    }
    setBusy(true)
    const abort = new AbortController()
    abortRef.current = abort
    try {
      const ids = await loadWorkspaceSelection(current.idsUrl, abort.signal, setProgress)
      if (abort.signal.aborted || latest.current.idsUrl !== current.idsUrl || latest.current.resetKey !== current.resetKey) return
      if (!ids.size) {
        current.onError('没有可选择的记录。')
        return
      }
      setSelectedIds(ids)
    } catch (reason) {
      if (!abort.signal.aborted && latest.current.idsUrl === current.idsUrl && latest.current.resetKey === current.resetKey
        && !(reason instanceof DOMException && reason.name === 'AbortError')) {
        if (!current.onRequestError?.(reason)) current.onError(readableApiError(reason, '无法选择全部记录，请重试。'))
      }
    } finally {
      abortRef.current = null
      setBusy(false)
      setProgress(null)
    }
  }, [busy, setSelectedIds])

  const clear = useCallback(() => { abortRef.current?.abort(); setSelectedIds(new Set()) }, [setSelectedIds])
  return { snapshot, busy, progress, cycle, clear }
}
