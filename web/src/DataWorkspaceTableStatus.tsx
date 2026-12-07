import { LoadingStatus } from './LoadingStatus'

export function DataWorkspaceTableEmptyState({ loading, colSpan }: { loading: boolean; colSpan: number }) {
  return <tr><td colSpan={colSpan} className="px-3 py-14 text-center text-sm text-muted">{loading ? <LoadingStatus>正在加载参考表...</LoadingStatus> : '当前没有符合条件的参考记录。'}</td></tr>
}

export function DataWorkspaceTableStatus({ loaded, total, loadingMore, fillCount, selectedCount }: { loaded: number; total: number; loadingMore: boolean; fillCount: number | null; selectedCount: number }) {
  return <div role="status" aria-live="polite" className="flex shrink-0 items-center justify-between border-t border-border-subtle px-3 py-1.5 text-xs text-muted">
    <span>已加载 {loaded} / {total} 条{loadingMore ? ' · 正在加载更多' : ''}</span>
    {fillCount !== null ? <span>将填充 {fillCount} 条</span> : selectedCount > 1 ? <span>已选 {selectedCount} 个单元格</span> : null}
  </div>
}
