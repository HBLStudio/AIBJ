import { CircleAlert, RefreshCw } from 'lucide-react'
import { LoadingStatus } from './LoadingStatus'

export function LaborListFeedback({ loading, failed, phase, error, onRetry }: {
  loading: boolean
  failed: boolean
  phase: 'initial' | 'refresh' | 'query'
  error?: string | null
  onRetry: () => void
}) {
  if (!failed && (!loading || phase === 'initial')) return null
  const message = failed
    ? error || (phase === 'refresh'
      ? '刷新未完成，当前内容未更新，请重试。'
      : phase === 'query'
        ? '当前条件查询失败，请重试。'
        : '工费列表加载失败，请重试。')
    : phase === 'refresh' ? '正在刷新工费列表…' : '正在查询工费列表…'
  return <div aria-label="工费列表加载反馈" role={failed ? 'alert' : undefined}
    className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm ${failed ? 'border-[#f4c8be] bg-[#fff7f5] text-[#a94a36]' : 'border-[#edf1f2] bg-[#f5faf8] text-[#607078]'}`}>
    {failed ? <span className="inline-flex min-w-0 items-start gap-2"><CircleAlert size={15} className="mt-0.5 shrink-0" />{message}</span> : <LoadingStatus>{message}</LoadingStatus>}
    {failed && <button type="button" onClick={onRetry} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button>}
  </div>
}

export function LaborListRefreshButton({ loading, onRefresh }: { loading: boolean; onRefresh: () => void }) {
  return <button type="button" aria-label="刷新工费列表" title="刷新工费列表" disabled={loading} onClick={onRefresh}
    className="grid size-10 shrink-0 place-items-center rounded-control border border-border bg-surface text-muted hover:bg-brand-surface disabled:cursor-wait disabled:opacity-50">
    <RefreshCw size={16} aria-hidden="true" />
  </button>
}
