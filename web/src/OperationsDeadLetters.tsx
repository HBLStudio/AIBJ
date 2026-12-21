import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, RotateCcw, X } from 'lucide-react'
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
  progressRecipientLabel?: string | null
  progressItemCount?: number
}

export type DeadLetterFilter = {
  jobType: string
  jobTypeLabel: string
  errorSummary: string
  errorLabel: string
}

function jobLabel(job: { jobType: string; jobTypeLabel?: string }) {
  return job.jobTypeLabel ?? job.jobType
}

export function DeadLetterOverview({
  groups,
  activeFilter,
  onSelectFilter,
}: {
  groups: DeadLetterGroup[]
  activeFilter?: DeadLetterFilter | null
  onSelectFilter?: (filter: DeadLetterFilter | null) => void
}) {
  if (!groups.length) return null
  return <section className="rounded-lg border border-border bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
      <div>
        <h2 className="text-sm font-semibold text-ink">失败分类</h2>
        {onSelectFilter && <p className="mt-0.5 text-xs text-muted">点击分类可筛选下方任务列表</p>}
      </div>
      {activeFilter && onSelectFilter && <button type="button" onClick={() => onSelectFilter(null)} className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-brand-surface px-2.5 py-1 text-xs font-medium text-brand hover:bg-[#dff2ec]"><X size={12} />清除筛选</button>}
    </div>
    <div className="overflow-x-auto"><table className="w-full min-w-[960px] text-left text-sm"><thead className="bg-surface-muted text-xs text-muted"><tr>
      <th className="px-4 py-3 font-medium">任务</th><th className="px-4 py-3 font-medium">失败原因</th><th className="px-4 py-3 text-right font-medium">数量</th><th className="px-4 py-3 font-medium">处理建议</th><th className="px-4 py-3 font-medium">最近失败</th>
    </tr></thead><tbody>{groups.map((group) => {
      const selected = activeFilter?.jobType === group.jobType && activeFilter?.errorSummary === group.errorSummary
      return <tr
        key={`${group.jobType}:${group.errorSummary}`}
        onClick={onSelectFilter ? () => onSelectFilter(selected ? null : {
          jobType: group.jobType,
          jobTypeLabel: group.jobTypeLabel ?? group.jobType,
          errorSummary: group.errorSummary,
          errorLabel: group.errorLabel ?? group.errorSummary,
        }) : undefined}
        className={`border-t border-border-subtle ${onSelectFilter ? 'cursor-pointer hover:bg-[#f6fbf9]' : ''} ${selected ? 'bg-brand-surface' : ''}`}
      >
        <td className="px-4 py-3 font-medium text-text">{group.jobTypeLabel ?? group.jobType}</td>
        <td className="max-w-[280px] truncate px-4 py-3 text-muted" title={group.errorSummary}>{group.errorLabel ?? group.errorSummary}</td>
        <td className="px-4 py-3 text-right tabular-nums text-muted">{group.count}</td>
        <td className="max-w-[320px] px-4 py-3 text-muted">{group.recommendationLabel ?? '请先核对失败原因再决定是否重试'}</td>
        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted">{formatDateTime(group.latestDeadLetteredAt)}</td>
      </tr>
    })}</tbody></table></div>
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
  activeFilter,
  onClearFilter,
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
  activeFilter?: DeadLetterFilter | null
  onClearFilter?: () => void
  onSelectJob: (job: DeadLetterJob) => void
  onPreviousPage: () => void
  onNextPage: () => void
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const visibleJobs = activeFilter
    ? jobs.filter((job) => job.jobType === activeFilter.jobType && (job.lastError ?? '').slice(0, 160) === (activeFilter.errorSummary === 'unknown_error' ? '' : activeFilter.errorSummary))
    : jobs

  return <section className="rounded-lg border border-border bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-ink">需要人工处理的失败</h2>
        {activeFilter && <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-brand-surface px-2 py-0.5 text-xs text-brand">
          <span>{activeFilter.jobTypeLabel} · {activeFilter.errorLabel}</span>
          {onClearFilter && <button type="button" aria-label="清除失败分类筛选" onClick={onClearFilter} className="hover:text-[#065747]"><X size={12} /></button>}
        </span>}
      </div>
      <span className="text-xs text-muted">更新于 {new Date(generatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
    </div>
    {visibleJobs.length === 0 ? <div className="px-4 py-10 text-center text-sm text-muted"><CheckCircle2 size={22} className="mx-auto mb-2 text-brand" />{activeFilter ? '本页暂无匹配该分类的失败任务' : '暂无需要人工处理的失败'}</div> : <div className="overflow-x-auto"><table className="w-full min-w-[880px] text-left text-sm"><thead className="bg-surface-muted text-xs text-muted"><tr>
      <th className="px-4 py-3 font-medium">任务</th><th className="px-4 py-3 font-medium">记录</th><th className="px-4 py-3 font-medium">失败原因</th><th className="px-4 py-3 font-medium">建议</th><th className="px-4 py-3 font-medium">时间</th><th className="px-4 py-3 text-right font-medium">操作</th>
    </tr></thead><tbody>{visibleJobs.map((job) => {
      const retryable = job.retryable !== false
      const expanded = expandedId === job.id
      const hasRawError = Boolean(job.lastError && job.lastError.trim() && job.lastError !== job.errorLabel)
      return <tr key={job.id} className="border-t border-border-subtle align-top">
        <td className="px-4 py-3 font-medium text-text">{jobLabel(job)}<span className="mt-0.5 block text-[11px] font-normal text-muted">{job.attempts}/{job.maxAttempts} 次</span></td>
        <td className="px-4 py-3 text-xs text-muted">{job.progressRecipientLabel ? <><span className="font-medium text-text">{job.progressRecipientLabel}</span>{job.progressItemCount ? <span className="mt-0.5 block">{job.progressItemCount} 条生产单</span> : null}</> : job.href && job.recordId ? <Link to={job.href} className="font-medium text-brand hover:underline">{job.recordId}</Link> : (job.recordId ?? '无飞书记录')}</td>
        <td className="max-w-[320px] px-4 py-3 text-muted">
          <div className="flex items-start gap-1.5">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[#b7791f]" />
            <div className="min-w-0 flex-1">
              <p className="break-words">{job.errorLabel ?? job.lastError ?? '未知错误'}</p>
              {hasRawError && <button type="button" onClick={() => setExpandedId(expanded ? null : job.id)} className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-brand hover:underline">
                {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                {expanded ? '收起原始报错' : '查看原始报错'}
              </button>}
              {expanded && job.lastError && <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap break-all rounded bg-surface-muted p-2 font-mono text-[11px] leading-5 text-text">{job.lastError}</pre>}
            </div>
          </div>
        </td>
        <td className="max-w-[240px] px-4 py-3 text-xs text-muted">{job.recommendationLabel ?? '请先核对失败原因再决定是否重试'}</td>
        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted">{formatDateTime(job.deadLetteredAt ?? job.createdAt)}</td>
        <td className="px-4 py-3 text-right"><button type="button" onClick={() => onSelectJob(job)} disabled={loading || retryingJobId !== null || !retryable} title={retryable ? '重试任务' : (job.recommendationLabel ?? '该失败不应重试')} aria-label={`重试任务 ${jobLabel(job)}`} className="inline-grid size-8 place-items-center rounded-md border border-border-strong text-brand hover:bg-brand-surface disabled:cursor-not-allowed disabled:opacity-50"><RotateCcw size={14} className={retryingJobId === job.id ? 'animate-spin' : ''} /></button></td>
      </tr>
    })}</tbody></table></div>}
    {total > 0 && <footer className="flex items-center justify-between border-t border-border-subtle px-4 py-2.5"><span className="text-xs text-muted">共 {total} 条 · 第 {page} / {pageCount} 页</span><div className="flex items-center gap-1"><button type="button" aria-label="上一页死信任务" disabled={page <= 1 || loading} onClick={onPreviousPage} className="grid size-8 place-items-center rounded-md border border-border bg-white text-muted hover:border-focus hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={15} /></button><button type="button" aria-label="下一页死信任务" disabled={page >= pageCount || loading} onClick={onNextPage} className="grid size-8 place-items-center rounded-md border border-border bg-white text-muted hover:border-focus hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={15} /></button></div></footer>}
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
  return <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !retrying) onClose() }}><section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="retry-dead-letter-title" className="ui-dialog w-full max-w-md rounded-xl border border-border bg-white shadow-2xl"><div className="border-b border-border-subtle px-5 py-4"><h2 id="retry-dead-letter-title" className="text-base font-semibold text-ink-strong">确认重试死信任务</h2><p className="mt-2 text-sm text-muted">将重新执行「{jobLabel(job)}」。重试后可能再次写入飞书，请先核实失败原因。</p>{job.recommendationLabel && <p className="mt-2 text-xs text-warning">{job.recommendationLabel}</p>}</div><div className="flex justify-end gap-2 px-5 py-4"><button ref={closeButtonRef} type="button" onClick={onClose} disabled={retrying} className="h-9 rounded-md border border-border bg-white px-4 text-sm font-semibold text-muted hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50">取消</button><UiButton type="button" onClick={onConfirm} disabled={retrying} variant="primary" size="md">{retrying ? '正在重试' : '确认重试'}</UiButton></div></section></div>
}

function lastIndex<T>(items: T[]) {
  return Math.max(0, items.length - 1)
}
