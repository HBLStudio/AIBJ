import { CircleAlert } from 'lucide-react'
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
    className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm ${failed ? 'border-danger-border bg-danger-surface text-danger' : 'border-border-subtle bg-[#f5faf8] text-muted'}`}>
    {failed ? <span className="inline-flex min-w-0 items-start gap-2"><CircleAlert size={15} className="mt-0.5 shrink-0" />{message}</span> : <LoadingStatus>{message}</LoadingStatus>}
    {failed && <button type="button" onClick={onRetry} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-danger-surface">重试</button>}
  </div>
}
