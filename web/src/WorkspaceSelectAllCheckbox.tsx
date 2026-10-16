import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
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
  onClear,
}: {
  snapshot: WorkspaceHeaderSelectSnapshot
  extra?: string
  onClear: () => void
}) {
  if (snapshot.selectedCount <= 0) return null
  return (
    <span className="inline-flex items-center gap-2 text-xs text-[#607078]">
      <span>{workspaceSelectionCountText(snapshot)}{extra ?? ''}</span>
      <button type="button" onClick={onClear} className="font-medium text-[#087f68] hover:underline">取消选择</button>
    </span>
  )
}

export function useWorkspaceHeaderSelection({
  pageIds,
  selectedIds,
  total,
  idsUrl,
  setSelectedIds,
  onError,
}: {
  pageIds: string[]
  selectedIds: Set<string>
  total: number
  idsUrl: string
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>
  onError: (message: string) => void
}) {
  const snapshot = workspaceHeaderSelectSnapshot({ pageIds, selectedIds, total })
  const [busy, setBusy] = useState(false)
  const latest = useRef({ snapshot, pageIds, total, idsUrl, onError })
  latest.current = { snapshot, pageIds, total, idsUrl, onError }

  const cycle = useCallback(async () => {
    const current = latest.current
    if (busy) return
    const action = workspaceHeaderSelectAction(current.snapshot, { pageCount: current.pageIds.length, total: current.total })
    if (action === 'clear') {
      setSelectedIds(new Set())
      return
    }
    if (action === 'select-page' || current.total <= current.pageIds.length) {
      setSelectedIds((ids) => selectWorkspacePageIds(ids, current.pageIds))
      return
    }
    setBusy(true)
    try {
      const payload = await requestJson<{ ids?: unknown }>(current.idsUrl)
      const ids = Array.isArray(payload.ids)
        ? payload.ids.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
        : []
      if (!ids.length) {
        current.onError('没有可选择的记录。')
        return
      }
      setSelectedIds(new Set(ids))
    } catch (reason) {
      current.onError(readableApiError(reason, '无法选择全部记录，请重试。'))
    } finally {
      setBusy(false)
    }
  }, [busy, setSelectedIds])

  const clear = useCallback(() => setSelectedIds(new Set()), [setSelectedIds])
  return { snapshot, busy, cycle, clear }
}
