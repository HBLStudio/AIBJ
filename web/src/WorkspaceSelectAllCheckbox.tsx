import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { Check, X } from 'lucide-react'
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
  const pageBreakdown = snapshot.offPageCount > 0
    ? `本页 ${snapshot.pageSelectedCount} 条 · 其他页 ${snapshot.offPageCount} 条`
    : null
  if (menu) return (
    <div data-workspace-selection-summary className="workspace-menu-selection">
      <span className="workspace-menu-selection-text">
        <span>{workspaceSelectionCountText(snapshot)}{extra && `，${extra}`}</span>
        {pageBreakdown && <span className="block text-xs font-medium tabular-nums text-brand">{pageBreakdown}</span>}
      </span>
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
    <div data-workspace-selection-summary className="inline-flex min-h-8 max-w-full items-center gap-2 rounded-lg border border-brand/20 bg-brand-surface py-px pl-2.5 pr-0.5 text-xs">
      <div role="status" aria-atomic="true" className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 py-1 tabular-nums">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-brand-ink">
          <span className="grid size-4 place-items-center rounded-full bg-brand-surface-hover text-brand" aria-hidden="true"><Check size={11} strokeWidth={2.5} /></span>
          <span>已选择 <strong className="text-sm leading-none">{snapshot.selectedCount}</strong> 条</span>
        </span>
        {pageBreakdown && <span className="whitespace-nowrap text-text">{pageBreakdown}</span>}
        {extra && <span className="text-warning">{extra}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <span aria-hidden="true" className="h-3.5 w-px bg-brand/20" />
        <button
          type="button"
          onClick={onClear}
          className="inline-flex min-h-7 items-center gap-1 whitespace-nowrap rounded-md px-1.5 font-medium text-brand-ink hover:bg-brand-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand pointer-coarse:min-h-9"
        >
          <X size={13} aria-hidden="true" />
          取消选择
        </button>
      </div>
    </div>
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
