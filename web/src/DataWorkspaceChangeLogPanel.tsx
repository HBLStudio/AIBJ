import { LoadingStatus } from './LoadingStatus'
import { referenceColumnDisplayLabel } from '../../shared/reference-config'
import { useEffect, useState } from 'react'
import { ChevronRight, History, RotateCcw, Search } from 'lucide-react'
import { requestJson } from './apiClient'
import { formatBeijingDateTime } from './dateTime'
import { readableApiError } from './errorMessages'
import { PersonBadge } from './PersonBadge'
import { handleSearchInputEscape } from './focusSearchShortcut'

export type DataWorkspaceChangeLogFilter = {
  recordId?: string
  businessId?: string
}

type ChangeLogChange = {
  field: string
  before: string
  after: string
}

type ChangeLogRecord = {
  id: string
  action: string
  label: string
  actorName: string
  actorUnionId: string | null
  actingAsRoleLabel: string | null
  businessId: string
  recordId: string
  recordDeleted: boolean
  changes: ChangeLogChange[]
  createdAt: string
  createdAtCursor: string
}

type ChangeLogCursor = { afterCreatedAt: string; afterId: string }

function emptyText(value: string) {
  return value.trim() ? value : '（空）'
}

export function DataWorkspaceChangeLogPanel({
  collapsed,
  category,
  idField,
  filter,
  onToggle,
}: {
  collapsed: boolean
  category: string
  idField: string
  filter: DataWorkspaceChangeLogFilter
  onToggle: (collapsed: boolean) => void
}) {
  if (collapsed) {
    return (
      <button
        type="button"
        aria-label="展开修改日志"
        title="展开修改日志"
        onClick={() => onToggle(false)}
        className="flex h-full w-10 shrink-0 items-start justify-center rounded-lg border border-[#dce5e6] bg-white pt-2 text-[#61727b] hover:text-[#087f68]"
      >
        <History size={16} />
      </button>
    )
  }

  return (
    <DataWorkspaceChangeLogBody
      category={category}
      idField={idField}
      filter={filter}
      onCollapse={() => onToggle(true)}
    />
  )
}

function DataWorkspaceChangeLogBody({
  category,
  idField,
  filter,
  onCollapse,
}: {
  category: string
  idField: string
  filter: DataWorkspaceChangeLogFilter
  onCollapse: () => void
}) {
  const [recordId, setRecordId] = useState(filter.recordId ?? '')
  const [businessId, setBusinessId] = useState(filter.businessId ?? '')
  const [searchInput, setSearchInput] = useState(filter.recordId ? '' : (filter.businessId ?? ''))
  const [search, setSearch] = useState(filter.recordId ? '' : (filter.businessId ?? ''))
  const [records, setRecords] = useState<ChangeLogRecord[]>([])
  const [nextCursor, setNextCursor] = useState<ChangeLogCursor | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    setRecordId(filter.recordId ?? '')
    setBusinessId(filter.businessId ?? '')
    setSearchInput(filter.recordId ? '' : (filter.businessId ?? ''))
    setSearch(filter.recordId ? '' : (filter.businessId ?? ''))
    setRecords([])
    setNextCursor(null)
  }, [category, filter.businessId, filter.recordId])

  useEffect(() => {
    const handle = window.setTimeout(() => setSearch(searchInput.trim()), 280)
    return () => window.clearTimeout(handle)
  }, [searchInput])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setRecords([])
    setNextCursor(null)
    const params = new URLSearchParams({ pageSize: '50' })
    if (recordId) params.set('recordId', recordId)
    else if (search) params.set('search', search)
    requestJson<{ records?: ChangeLogRecord[]; nextCursor?: ChangeLogCursor | null }>(
      `/api/data/tables/${encodeURIComponent(category)}/change-logs?${params}`,
      { signal: controller.signal },
    ).then((body) => {
      setRecords(body.records ?? [])
      setNextCursor(body.nextCursor ?? null)
    }).catch((reason) => {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
        setError(readableApiError(reason, '修改日志加载失败，请稍后重试。'))
        setRecords([])
        setNextCursor(null)
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [category, recordId, retryKey, search])

  async function loadMore() {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        pageSize: '50',
        afterCreatedAt: nextCursor.afterCreatedAt,
        afterId: nextCursor.afterId,
      })
      if (recordId) params.set('recordId', recordId)
      else if (search) params.set('search', search)
      const body = await requestJson<{ records?: ChangeLogRecord[]; nextCursor?: ChangeLogCursor | null }>(
        `/api/data/tables/${encodeURIComponent(category)}/change-logs?${params}`,
      )
      setRecords((current) => [...current, ...(body.records ?? [])])
      setNextCursor(body.nextCursor ?? null)
    } catch (reason) {
      setError(readableApiError(reason, '修改日志加载失败，请稍后重试。'))
    } finally {
      setLoadingMore(false)
    }
  }

  const title = recordId && businessId
    ? `${category}修改日志 · ${businessId}`
    : `${category}修改日志`
  const scoped = Boolean(recordId)

  return (
    <aside
      aria-labelledby="data-change-log-title"
      className="flex h-full max-h-full min-h-0 min-w-0 w-[min(22.5rem,32vw)] shrink-0 flex-col overflow-hidden rounded-lg border border-[#dce5e6] bg-white"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-[#edf1f2] px-3 py-2.5">
        <h2 id="data-change-log-title" className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold text-[#2a3c45]">
          <History size={16} aria-hidden="true" className="shrink-0 text-[#087f68]" />
          <span className="min-w-0 truncate">{title}</span>
        </h2>
        <button
          type="button"
          aria-label="收起修改日志"
          title="收起"
          onClick={onCollapse}
          className="grid size-8 shrink-0 place-items-center rounded-md text-[#61727b] hover:bg-[#f4f7f6] hover:text-[#087f68]"
        >
          <ChevronRight size={16} />
        </button>
      </header>
      <div className="flex shrink-0 items-center gap-2 border-b border-[#edf1f2] px-3 py-2">
        {scoped ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span className="inline-flex h-8 min-w-0 items-center truncate rounded-md border border-[#dce5e6] bg-[#f7faf9] px-2.5 text-xs text-[#2a3c45]">仅看 {businessId || idField}</span>
            <button type="button" onClick={() => { setRecordId(''); setBusinessId(''); setSearchInput(''); setSearch('') }} className="shrink-0 text-xs font-medium text-[#087f68] hover:text-[#056a57]">查看整表</button>
          </div>
        ) : (
          <label className="relative min-w-0 flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#849087]" />
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onKeyDown={(event) => handleSearchInputEscape(event, searchInput, {
                onClear: () => { setSearchInput(''); setSearch('') },
                onBlur: () => event.currentTarget.blur(),
              })}
              placeholder={`按${idField}查找`}
              aria-label={`按${idField}查找修改日志`}
              className="h-8 w-full rounded-md border border-[#dce5e6] bg-white pl-8 pr-2 text-xs outline-none focus:border-[#6fb9aa]"
            />
          </label>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {loading && !records.length && <p className="py-10 text-center text-sm text-[#607078]"><LoadingStatus>正在加载修改日志...</LoadingStatus></p>}
        {!loading && error && !records.length && (
          <div role="alert" className="flex items-start justify-between gap-2 rounded-md border border-[#f0c5bb] bg-[#fff7f5] px-3 py-3 text-sm text-[#a94a36]">
            <span>{error}</span>
            <button type="button" onClick={() => setRetryKey((value) => value + 1)} title="重新加载修改日志" aria-label="重新加载修改日志" className="inline-grid size-8 shrink-0 place-items-center rounded border border-[#f0c5bb] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button>
          </div>
        )}
        {!loading && !error && !records.length && (
          <p className="py-10 text-center text-sm text-[#607078]">{search || scoped ? '没有匹配的修改记录。' : '还没有修改记录。'}</p>
        )}
        {records.length > 0 && (
          <ol className="grid gap-3">
            {records.map((record) => (
              <li key={record.id} className="rounded-lg border border-[#edf1f2] bg-[#fbfcfc] px-3 py-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-[#edf6ef] px-1.5 py-0.5 text-[11px] font-medium text-[#087f68]">{record.label}</span>
                      {!scoped && record.businessId && (
                        <button
                          type="button"
                          onClick={() => { setRecordId(record.recordId); setBusinessId(record.businessId); setSearchInput(''); setSearch('') }}
                          className="truncate text-sm font-medium text-[#2a3c45] hover:text-[#087f68]"
                          title={`只看 ${record.businessId}`}
                        >
                          {record.businessId}
                        </button>
                      )}
                      {record.recordDeleted && <span className="text-xs text-[#a94a36]">已删除</span>}
                    </div>
                    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#607078]">
                      <PersonBadge person={{ name: record.actorName, unionId: record.actorUnionId }} size="xs" />
                    </div>
                  </div>
                  <time className="shrink-0 text-[11px] tabular-nums text-[#607078]">{formatBeijingDateTime(record.createdAt)}</time>
                </div>
                {record.changes.length > 0 && (
                  <ul className="mt-2.5 grid gap-1.5 text-xs text-[#40525b]">
                    {record.changes.map((change) => (
                      <li key={`${record.id}:${change.field}`} className="min-w-0 break-words">
                        <span className="font-medium text-[#2a3c45]">{referenceColumnDisplayLabel(category, change.field)}</span>
                        <span className="mx-1.5 text-[#607078]">{emptyText(change.before)}</span>
                        <span className="text-[#607078]">→</span>
                        <span className="ml-1.5">{emptyText(change.after)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {record.action === 'reference.delete' && <p className="mt-2.5 text-xs text-[#52645c]">删除了这条记录。</p>}
                {record.action !== 'reference.delete' && record.changes.length === 0 && (
                  <p className="mt-2.5 text-xs text-[#607078]">没有可展示的字段变化。</p>
                )}
              </li>
            ))}
          </ol>
        )}
        {error && records.length > 0 && (
          <div role="alert" className="mt-3 flex items-center justify-between gap-3 text-sm text-[#a94a36]">
            <span>{error}</span>
            <button type="button" onClick={() => { void loadMore() }} className="font-medium text-[#087f68]">重试</button>
          </div>
        )}
        {nextCursor && (
          <div className="mt-3 flex justify-center">
            <button type="button" disabled={loadingMore} onClick={() => { void loadMore() }} className="inline-flex h-8 items-center rounded-md border border-[#dce5e6] bg-white px-3 text-xs text-[#087f68] hover:border-[#8fbcb0] disabled:cursor-wait disabled:opacity-50">
              {loadingMore ? <LoadingStatus>正在加载...</LoadingStatus> : '加载更多'}
            </button>
          </div>
        )}
      </div>
    </aside>
  )
}
