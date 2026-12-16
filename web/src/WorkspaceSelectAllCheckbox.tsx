import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { Check } from 'lucide-react'
import { useCheckboxDrag } from './useCheckboxDrag'
import {
  clearWorkspacePageIds,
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
  if (state === 'page') return <Check size={12} strokeWidth={3} aria-hidden="true" className="text-brand" />
  if (state === 'mixed') return <span className="block h-0.5 w-2.5 rounded-full bg-brand" />
  return null
}

export function WorkspaceSelectAllCheckbox({
  snapshot,
  noun,
  disabled = false,
  workspace,
  checkboxName,
  onToggle,
}: {
  snapshot: WorkspaceHeaderSelectSnapshot
  noun: string
  disabled?: boolean
  workspace: 'quote' | 'labor' | 'contract' | 'production'
  checkboxName: string
  onToggle: () => void
}) {
  const label = workspaceHeaderSelectLabel(noun, snapshot)
  const name = workspaceHeaderCheckboxName(checkboxName, snapshot)
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={snapshot.state === 'mixed' ? 'mixed' : snapshot.state === 'none' ? false : true}
      aria-label={name}
      title={label}
      data-workspace-select-all={workspace}
      data-select-state={snapshot.state}
      disabled={disabled}
      onClick={() => { if (!disabled) onToggle() }}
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
  const menu = useWorkspaceActionMenu()
  if (snapshot.selectedCount <= 0) {
    if (!menu) return null
    return (
      <div data-workspace-selection-summary data-empty className="workspace-menu-selection">
        <span className="workspace-menu-selection-text">未勾选批量记录</span>
      </div>
    )
  }
  const summary = <>
    <span>{`${workspaceSelectionCountText(snapshot)}${extra ?? ''}`}</span>
    {snapshot.offPageCount > 0 && <span className="block text-xs font-medium tabular-nums text-brand">本页 {snapshot.pageSelectedCount} 条 · 其他页 {snapshot.offPageCount} 条</span>}
  </>
  if (menu) return (
    <div data-workspace-selection-summary className="workspace-menu-selection">
      <span className="workspace-menu-selection-text">{summary}</span>
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        className="workspace-menu-selection-clear"
        onClick={() => {
          menu.close(true)
          onClear()
        }}
      >
        取消选择
      </button>
    </div>
  )
  return (
    <span data-workspace-selection-summary className="inline-flex items-center gap-2 text-xs text-muted">
      <span role="status">{summary}</span>
      <button type="button" onClick={onClear} className="font-medium text-brand hover:underline">取消选择</button>
    </span>
  )
}

export function useWorkspaceHeaderSelection({
  pageIds,
  dragIds = pageIds,
  selectedIds,
  setSelectedIds,
}: {
  pageIds: string[]
  dragIds?: (string | null | undefined)[]
  selectedIds: Set<string>
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>
}) {
  const snapshot = workspaceHeaderSelectSnapshot({ pageIds, selectedIds })
  const cycle = useCallback(() => {
    const action = workspaceHeaderSelectAction(snapshot)
    setSelectedIds((ids) => action === 'clear-page' ? clearWorkspacePageIds(ids, pageIds) : selectWorkspacePageIds(ids, pageIds))
  }, [pageIds, setSelectedIds, snapshot])
  const clear = useCallback(() => { setSelectedIds(new Set()) }, [setSelectedIds])
  const drag = useCheckboxDrag(pageIds, dragIds, selectedIds, setSelectedIds)
  return { snapshot, cycle, clear, drag }
}
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'
