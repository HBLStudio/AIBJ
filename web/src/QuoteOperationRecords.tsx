import { useDetailErrorNotification } from './DetailErrorNotifications'
import { LoadingStatus } from './LoadingStatus'
import { useEffect, useState } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { formatBeijingDateTime } from './dateTime'
import { AppRecordLink } from './AppRecordLink'
import { PersonBadge } from './PersonBadge'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { operationRecordStatusChange } from './operationRecordLabels'

type OperationRecord = {
  id: string
  kind: 'create' | 'approval' | 'save' | 'maintenance'
  label: string
  actorName: string
  actorUnionId: string | null
  beforeStatus: string | null
  afterStatus: string | null
  reason: string | null
  sourceRecordId?: string | null
  createdAt: string
}

function operationKindLabel(kind: OperationRecord['kind']) {
  if (kind === 'maintenance') return '系统维护'
  return kind === 'create' ? '创建' : kind === 'approval' ? '审批' : '保存'
}

function operationKindClass(kind: OperationRecord['kind']) {
  if (kind === 'maintenance') return 'bg-[#edf1f5] text-[#536176]'
  if (kind === 'create') return 'bg-[#edf3f8] text-[#35627a]'
  if (kind === 'approval') return 'bg-[#edf6ef] text-[#087f68]'
  return 'bg-[#f2f5f6] text-[#607078]'
}

function operationYear(value: string) {
  const formatted = formatBeijingDateTime(value)
  return formatted.slice(0, 4)
}

function operationTime(value: string, showYear: boolean) {
  const formatted = formatBeijingDateTime(value)
  return showYear ? formatted : formatted.slice(5)
}

type OperationRecordCursor = { afterCreatedAt: string; afterId: string }

export function QuoteOperationRecords({ recordId, refreshKey = 0, endpointBase = '/api/quotes' }: { recordId: string; refreshKey?: number; endpointBase?: string }) {
  const [records, setRecords] = useState<OperationRecord[]>([])
  const [expanded, setExpanded] = useState(false)
  const [cursor, setCursor] = useState<OperationRecordCursor | null>(null)
  const [nextCursor, setNextCursor] = useState<OperationRecordCursor | null>(null)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const notificationErrors = useDetailErrorNotification(error, '操作记录加载失败')
  const [retryKey, setRetryKey] = useState(0)
  const pageSize = 50

  useEffect(() => {
    setExpanded(false)
    setCursor(null)
    setNextCursor(null)
    setRecords([])
  }, [recordId, refreshKey])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    const query = expanded
      ? `pageSize=${pageSize}${cursor ? `&afterCreatedAt=${encodeURIComponent(cursor.afterCreatedAt)}&afterId=${encodeURIComponent(cursor.afterId)}` : ''}`
      : 'view=summary'
    requestJson<{ records?: OperationRecord[]; total?: number; nextCursor?: OperationRecordCursor | null }>(`${endpointBase}/${encodeURIComponent(recordId)}/operation-records?${query}`, { signal: controller.signal })
      .then((body) => {
        const nextRecords = body.records ?? []
        setRecords((current) => expanded && cursor ? [...current, ...nextRecords] : nextRecords)
        setNextCursor(body.nextCursor ?? null)
        setTotal((current) => {
          if (typeof body.total === 'number' && Number.isFinite(body.total)) {
            if (body.total === 0 && expanded && cursor) return current
            return Math.max(0, body.total)
          }
          return body.records?.length ?? 0
        })
        setError(null)
      })
      .catch((reason) => {
        if (!(reason instanceof DOMException && reason.name === 'AbortError')) setError(readableApiError(reason, '操作记录加载失败'))
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [cursor, endpointBase, expanded, recordId, refreshKey, retryKey])

  const isLoadingMore = expanded && Boolean(cursor) && loading
  const hiddenCount = Math.max(0, total - 4)

  function expandTimeline() {
    setRecords([])
    setCursor(null)
    setNextCursor(null)
    setExpanded(true)
  }

  return <section className="overflow-hidden rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <header className="flex items-center justify-between border-b border-[#edf1f2] px-4 py-3">
      <h2 className="text-sm font-semibold text-[#2a3c45]">操作记录</h2>
    </header>
    <div>
      {loading && !records.length && <p className="px-4 py-8 text-center text-sm text-[#607078]"><LoadingStatus>正在加载操作记录...</LoadingStatus></p>}
      {!loading && error && <div role={notificationErrors ? undefined : "alert"} className="flex items-center justify-between gap-3 px-4 py-4 text-sm text-[#a94a36]">{!notificationErrors && <span>{error}</span>}<button type="button" onClick={() => setRetryKey((value) => value + 1)} title="重新加载操作记录" aria-label="重新加载操作记录" className="inline-grid size-8 shrink-0 place-items-center rounded border border-[#f0c5bb] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button></div>}
      {!loading && !error && !records.length && <p className="px-4 py-8 text-center text-sm text-[#607078]">暂无创建、审批或保存记录</p>}
      {!error && records.length > 0 && <div className="px-5 py-5">
        <ol className="grid gap-x-5 gap-y-7" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
          {records.map((record, index) => {
            const previous = records[index - 1]
            const next = records[index + 1]
            const crossesYear = Boolean((previous && operationYear(previous.createdAt) !== operationYear(record.createdAt)) || (next && operationYear(next.createdAt) !== operationYear(record.createdAt)))
            const sequence = !expanded && total > 4 && index >= 2 ? total - records.length + index + 1 : index + 1
            const kindLabel = operationKindLabel(record.kind)
            const kindClass = operationKindClass(record.kind)
            const statusChange = operationRecordStatusChange(record.beforeStatus, record.afterStatus)
            return <li key={`${record.kind}-${record.id}`} className="relative min-w-0">
              {records.length > 1 && <div aria-hidden="true" className="absolute left-0 right-0 top-5 h-px bg-[#dce9e5]" />}
              <div className="relative flex h-10 items-center">
                <div aria-label={`第 ${sequence} 次${kindLabel}记录`} className={`grid size-10 shrink-0 place-items-center rounded-full border-2 border-white text-sm font-semibold tabular-nums shadow-[0_1px_3px_rgba(15,23,42,0.12)] ${record.kind === 'maintenance' ? 'bg-[#edf1f5] text-[#536176]' : record.kind === 'approval' ? 'bg-[#087f68] text-white' : record.kind === 'create' ? 'bg-[#e7f0f6] text-[#35627a]' : 'bg-[#eef4f2] text-[#47615a]'}`} title={`第 ${sequence} 次${kindLabel}记录`}>
                  {sequence}
                </div>
              </div>
              <time className="mt-3 block break-words text-sm font-semibold leading-5 tabular-nums text-[#53645f]">{operationTime(record.createdAt, crossesYear)}</time>
              <div className="mt-3 border-l-2 border-[#dce9e5] pl-3">
                <div className="flex flex-wrap items-center gap-1.5"><span className="break-words text-sm font-medium leading-5 text-[#2a3c45]">{record.label}</span><span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${kindClass}`}>{kindLabel}</span></div>
                {record.sourceRecordId && <div className="mt-1.5 break-all text-xs leading-5 text-[#607078]">原记录 ID <AppRecordLink to={`/quotes/${encodeURIComponent(record.sourceRecordId)}`} title={`打开原记录 ${record.sourceRecordId}`}>{record.sourceRecordId}</AppRecordLink></div>}
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#607078]"><PersonBadge person={{ name: record.actorName, unionId: record.actorUnionId }} size="xs" />{statusChange && <span className="break-words">{statusChange.beforeStatus} <span className="mx-1 text-[#607078]">→</span> {statusChange.afterStatus}</span>}</div>
                {record.reason && <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-5 text-[#52645c]">{record.reason}</p>}
              </div>
            </li>
          })}
        </ol>
        {!expanded && total > 4 && <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-[#dce5e6] pt-4 text-sm"><span className="text-[#607078]">已展示最早 2 次和最近 2 次，中间省略 {hiddenCount} 次</span><button type="button" onClick={expandTimeline} className="inline-flex items-center gap-1.5 font-medium text-[#087f68] hover:text-[#056a57]"><span>查看更多操作记录</span><ChevronDown size={16} /></button></div>}
        {expanded && nextCursor && <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-[#dce5e6] pt-4 text-sm"><span className="text-[#607078]">已显示 {records.length} / {total} 次操作</span><button type="button" disabled={isLoadingMore} onClick={() => setCursor(nextCursor)} className="inline-flex items-center gap-1.5 font-medium text-[#087f68] hover:text-[#056a57] disabled:cursor-wait disabled:opacity-50"><span>{isLoadingMore ? <LoadingStatus>正在加载...</LoadingStatus> : '继续查看更多'}</span><ChevronDown size={16} /></button></div>}
      </div>}
    </div>
  </section>
}
