import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { formatDateTime } from './OperationsFormat'
import { UiButton } from './UiButton'

export type DeadLetterGroup = {
  jobType: string
  jobTypeLabel?: string
  errorSummary: string
  errorLabel?: string
  count: number
  oldestDeadLetteredAt: string | null
  latestDeadLetteredAt: string | null
  recommendation?: string
  recommendationLabel?: string
  retryable?: boolean
}

export type DeadLetterJob = {
  id: string
  jobType: string
  jobTypeLabel?: string
  attempts: number
  maxAttempts: number
  lastError: string | null
  errorLabel?: string
  createdAt: string
  deadLetteredAt: string | null
  outboxId: string | null
  recordId?: string | null
  href?: string | null
  recommendation?: string
  recommendationLabel?: string
  retryable?: boolean
}

function jobLabel(job: { jobType: string; jobTypeLabel?: string }) {
  return job.jobTypeLabel ?? job.jobType
}

export function DeadLetterOverview({ groups }: { groups: DeadLetterGroup[] }) {
  if (!groups.length) return null
  return <section className="rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <div className="border-b border-[#edf1f2] px-4 py-3">
      <h2 className="text-sm font-semibold text-[#2a3c45]">失败分类</h2>
    </div>
    <div className="overflow-x-auto"><table className="w-full min-w-[960px] text-left text-sm"><thead className="bg-[#f8fafb] text-xs text-[#607078]"><tr>
      <th className="px-4 py-3 font-medium">任务</th><th className="px-4 py-3 font-medium">失败原因</th><th className="px-4 py-3 text-right font-medium">数量</th><th className="px-4 py-3 font-medium">处理建议</th><th className="px-4 py-3 font-medium">最近失败</th>
    </tr></thead><tbody>{groups.map((group) => <tr key={`${group.jobType}:${group.errorSummary}`} className="border-t border-[#edf1f2]">
      <td className="px-4 py-3 font-medium text-[#40525b]">{group.jobTypeLabel ?? group.jobType}</td>
      <td className="max-w-[280px] truncate px-4 py-3 text-[#607078]" title={group.errorSummary}>{group.errorLabel ?? group.errorSummary}</td>
      <td className="px-4 py-3 text-right tabular-nums text-[#607078]">{group.count}</td>
      <td className="max-w-[320px] px-4 py-3 text-[#607078]">{group.recommendationLabel ?? '请先核对失败原因再决定是否重试'}</td>
      <td className="whitespace-nowrap px-4 py-3 text-xs text-[#607078]">{formatDateTime(group.latestDeadLetteredAt)}</td>
    </tr>)}</tbody></table></div>
  </section>
}

export function DeadLetterJobTable({
  jobs,
  total,
  page,
  pageCount,
  loading,
  generatedAt,
  retryingJobId,
  onSelectJob,
  onPreviousPage,
  onNextPage,
}: {
  jobs: DeadLetterJob[]
  total: number
  page: number
  pageCount: number
  loading: boolean
  generatedAt: string
  retryingJobId: string | null
  onSelectJob: (job: DeadLetterJob) => void
  onPreviousPage: () => void
  onNextPage: () => void
}) {
  return <section className="rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <div className="flex items-center justify-between gap-3 border-b border-[#edf1f2] px-4 py-3">
      <div>
        <h2 className="text-sm font-semibold text-[#2a3c45]">需要人工处理的失败</h2>
      </div>
      <span className="text-xs text-[#607078]">更新于 {new Date(generatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
    </div>
    {jobs.length === 0 ? <div className="px-4 py-10 text-center text-sm text-[#607078]"><CheckCircle2 size={22} className="mx-auto mb-2 text-[#087f68]" />暂无需要人工处理的失败</div> : <div className="overflow-x-auto"><table className="w-full min-w-[880px] text-left text-sm"><thead className="bg-[#f8fafb] text-xs text-[#607078]"><tr>
      <th className="px-4 py-3 font-medium">任务</th><th className="px-4 py-3 font-medium">记录</th><th className="px-4 py-3 font-medium">失败原因</th><th className="px-4 py-3 font-medium">建议</th><th className="px-4 py-3 font-medium">时间</th><th className="px-4 py-3 text-right font-medium">操作</th>
    </tr></thead><tbody>{jobs.map((job) => {
      const retryable = job.retryable !== false
      return <tr key={job.id} className="border-t border-[#edf1f2]">
        <td className="px-4 py-3 font-medium text-[#40525b]">{jobLabel(job)}<span className="mt-0.5 block text-[11px] font-normal text-[#607078]">{job.attempts}/{job.maxAttempts} 次</span></td>
        <td className="px-4 py-3 text-xs text-[#607078]">{job.href && job.recordId ? <Link to={job.href} className="font-medium text-[#087f68] hover:underline">{job.recordId}</Link> : (job.recordId ?? '无飞书记录')}</td>
        <td className="max-w-[280px] truncate px-4 py-3 text-[#607078]" title={job.lastError ?? ''}><span className="inline-flex items-center gap-1"><AlertTriangle size={14} className="shrink-0 text-[#b7791f]" />{job.errorLabel ?? job.lastError ?? '未知错误'}</span></td>
        <td className="max-w-[240px] px-4 py-3 text-xs text-[#607078]">{job.recommendationLabel ?? '请先核对失败原因再决定是否重试'}</td>
        <td className="whitespace-nowrap px-4 py-3 text-xs text-[#607078]">{formatDateTime(job.deadLetteredAt ?? job.createdAt)}</td>
        <td className="px-4 py-3 text-right"><button type="button" onClick={() => onSelectJob(job)} disabled={loading || retryingJobId !== null || !retryable} title={retryable ? '重试任务' : (job.recommendationLabel ?? '该失败不应重试')} aria-label={`重试任务 ${jobLabel(job)}`} className="inline-grid size-8 place-items-center rounded-md border border-[#b9d8cf] text-[#087f68] hover:bg-[#eef8f5] disabled:cursor-not-allowed disabled:opacity-50"><RotateCcw size={14} className={retryingJobId === job.id ? 'animate-spin' : ''} /></button></td>
      </tr>
    })}</tbody></table></div>}
    {total > 0 && <footer className="flex items-center justify-between border-t border-[#edf1f2] px-4 py-2.5"><span className="text-xs text-[#607078]">共 {total} 条 · 第 {page} / {pageCount} 页</span><div className="flex items-center gap-1"><button type="button" aria-label="上一页死信任务" disabled={page <= 1 || loading} onClick={onPreviousPage} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={15} /></button><button type="button" aria-label="下一页死信任务" disabled={page >= pageCount || loading} onClick={onNextPage} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={15} /></button></div></footer>}
  </section>
}

export function RetryDeadLetterDialog({
  job,
  retrying,
  onClose,
  onConfirm,
}: {
  job: DeadLetterJob | null
  retrying: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  const dialogRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const retryingRef = useRef(retrying)

  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => { retryingRef.current = retrying }, [retrying])
  useEffect(() => {
    if (!job) return
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!retryingRef.current) {
          event.preventDefault()
          onCloseRef.current()
        }
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      if (!focusable.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[lastIndex(focusable)]
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      const previousFocus = previousFocusRef.current
      if (previousFocus?.isConnected) previousFocus.focus()
      previousFocusRef.current = null
    }
  }, [job])

  if (!job) return null
  return <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !retrying) onClose() }}><section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="retry-dead-letter-title" className="ui-dialog w-full max-w-md rounded-xl border border-[#dce5e6] bg-white shadow-2xl"><div className="border-b border-[#e5ebec] px-5 py-4"><h2 id="retry-dead-letter-title" className="text-base font-semibold text-[#1f3038]">确认重试死信任务</h2><p className="mt-2 text-sm text-[#607078]">将重新投递{jobLabel(job)}，Worker 可能再次写入飞书。请仅在已核实失败原因后继续。</p>{job.recommendationLabel && <p className="mt-2 text-xs text-[#825e2d]">{job.recommendationLabel}</p>}</div><div className="flex justify-end gap-2 px-5 py-4"><button ref={closeButtonRef} type="button" onClick={onClose} disabled={retrying} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-semibold text-[#607078] hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50">取消</button><UiButton type="button" onClick={onConfirm} disabled={retrying} variant="primary" size="md">{retrying ? '正在重试' : '确认重试'}</UiButton></div></section></div>
}

function lastIndex<T>(items: T[]) {
  return Math.max(0, items.length - 1)
}
