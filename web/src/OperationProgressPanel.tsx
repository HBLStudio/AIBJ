import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Activity, CircleAlert } from 'lucide-react'
import { formatBeijingDateTime } from './dateTime'
import { CopyRequestErrorButton } from './CopyRequestErrorButton'
import {
  formatOperationDuration,
  inboxAttentionOperations,
  operationRecordHref,
  operationRecordLabel,
  operationStatusDetail,
  type Operation,
} from './operationCopy'

export function OperationAttentionStrip({
  operations,
  active,
  onNavigateAway,
}: {
  operations: Operation[]
  active: boolean
  onNavigateAway: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const attention = useMemo(() => inboxAttentionOperations(operations, now), [operations, now])
  const running = attention.some((item) => item.status === 'running')
  useEffect(() => {
    if (!active || !running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active, running])
  if (!attention.length) return null
  return <div className="shrink-0 border-b border-[#e7ece8]">
    {attention.map((operation) => {
      const href = operationRecordHref(operation)
      const recordLabel = operationRecordLabel(operation)
      const endedAt = operation.finishedAt ?? now
      const failed = operation.status === 'failure'
      return <article key={operation.id} className={`relative border-b border-[#eef2ef] border-l-4 px-5 py-3 last:border-b-0 ${failed ? 'border-l-[#e76f51] bg-danger-surface' : 'border-l-brand bg-white'}`}>
        <div className="grid grid-cols-[auto_minmax(0,1fr)_max-content] items-start gap-3">
          {failed
            ? <CircleAlert size={18} className="mt-0.5 text-[#e76f51]" aria-hidden="true" />
            : <Activity size={18} className="mt-0.5 animate-pulse text-brand" aria-hidden="true" />}
          <div className="min-w-0">
            {href ? <Link to={href} onClick={onNavigateAway} className="block truncate text-sm font-semibold text-ink hover:text-brand">{operation.label}</Link> : <h3 className="truncate text-sm font-semibold text-ink">{operation.label}</h3>}
            <p className="mt-1 truncate text-xs text-muted">耗时：{formatOperationDuration(operation.startedAt, endedAt)}</p>
            <p className="mt-0.5 truncate text-xs text-muted">记录：{href ? <Link to={href} onClick={onNavigateAway} className="text-brand underline decoration-border-strong underline-offset-2 hover:text-brand-hover">{recordLabel}</Link> : recordLabel}</p>
            <p className={`mt-0.5 text-xs leading-5 ${failed ? 'text-danger' : 'text-muted'}`} {...(failed ? { role: 'alert' } : {})}>
              {operationStatusDetail(operation)}
              {operation.requestId ? <span className="mt-0.5 block">请求 ID：<code className="select-text">{operation.requestId}</code></span> : null}
              {failed && <CopyRequestErrorButton text={`${operation.label} · ${recordLabel}：${operationStatusDetail(operation)}${operation.requestId ? ` 请求 ID：${operation.requestId}` : ''}`} />}
            </p>
          </div>
          <time className="shrink-0 text-[11px] tabular-nums text-muted" dateTime={new Date(operation.finishedAt ?? operation.startedAt).toISOString()}>{formatBeijingDateTime(operation.finishedAt ?? operation.startedAt)}</time>
        </div>
        <span className="mt-3 block h-1 overflow-hidden rounded-full bg-[#e8efeb]" aria-label={`进度 ${operation.progress}%`}>
          <span className={`block h-full rounded-full ${failed ? 'bg-[#e76f51]' : 'bg-brand'}`} style={{ width: `${operation.status === 'running' ? Math.max(operation.progress, 8) : 100}%` }} />
        </span>
      </article>
    })}
  </div>
}
