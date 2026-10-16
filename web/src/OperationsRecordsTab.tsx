import { LoadingStatus } from './LoadingStatus'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ChevronLeft, ChevronRight, Download, RotateCcw, Search } from 'lucide-react'
import { requestBlob, requestJson } from './apiClient'
import { downloadBlob } from './downloadFile'
import { readableApiError } from './errorMessages'
import { formatDateTime } from './OperationsFormat'
import { UiButton } from './UiButton'

export type OpsDossierRecord = {
  id: string
  kind: 'quote' | 'labor' | 'contract'
  kindLabel: string
  recordId: string | null
  status: string
  customer: string | null
  updatedAt: string
  href: string | null
}

export type OpsTimelineEvent = {
  id: string
  kind: string
  kindLabel: string
  type: string
  typeLabel: string
  title: string
  detail: string | null
  actorName: string | null
  status: string | null
  statusLabel: string | null
  createdAt: string
  downloadHref: string | null
}

export type OpsExportItem = {
  id: string
  fileName: string
  recordCount: number
  actorName: string | null
  exportedAt: string
  relatedRecordIds: string[]
  downloadable: boolean
  href: string | null
}

type RecordsView = 'records' | 'exports'

const EXPORT_PAGE_SIZE = 50

function kindClass(kind: string) {
  if (kind === 'approval') return 'bg-[#edf6ef] text-[#087f68]'
  if (kind === 'comment') return 'bg-[#eef4fb] text-[#35627a]'
  if (kind === 'notification') return 'bg-[#edf7f5] text-[#0f6f62]'
  if (kind === 'export') return 'bg-[#eef6fb] text-[#1d5c86]'
  if (kind === 'job' || kind === 'sync') return 'bg-[#fff6e8] text-[#9a6700]'
  return 'bg-[#f2f5f6] text-[#607078]'
}

function recordKey(record: Pick<OpsDossierRecord, 'kind' | 'id'>) {
  return `${record.kind}:${record.id}`
}

export function OperationsRecordsTab({ refreshSeq }: { refreshSeq: number }) {
  const [view, setView] = useState<RecordsView>('records')
  const [draft, setDraft] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [records, setRecords] = useState<OpsDossierRecord[] | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [timelineRecord, setTimelineRecord] = useState<OpsDossierRecord | null>(null)
  const [events, setEvents] = useState<OpsTimelineEvent[]>([])
  const [exportDraft, setExportDraft] = useState('')
  const [exportQuery, setExportQuery] = useState('')
  const [exportItems, setExportItems] = useState<OpsExportItem[]>([])
  const [exportTotal, setExportTotal] = useState(0)
  const [exportPage, setExportPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [timelineLoading, setTimelineLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const loadControllerRef = useRef<AbortController | null>(null)
  const timelineControllerRef = useRef<AbortController | null>(null)
  const downloadControllerRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const exportPageCount = Math.max(1, Math.ceil(exportTotal / EXPORT_PAGE_SIZE))

  const loadSearch = useCallback(async (query: string) => {
    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    setLoading(true)
    setError(null)
    try {
      const payload = await requestJson<{ records: OpsDossierRecord[] }>(`/api/admin/records?q=${encodeURIComponent(query)}`, { signal: controller.signal })
      if (!mountedRef.current || controller.signal.aborted) return
      setRecords(payload.records)
      setSelectedKey((current) => current && payload.records.some((item) => recordKey(item) === current) ? current : null)
    } catch (reason) {
      if (!mountedRef.current || controller.signal.aborted) return
      setError(readableApiError(reason, '记录履历暂时不可用，请稍后重试。'))
    } finally {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null
        if (mountedRef.current && !controller.signal.aborted) setLoading(false)
      }
    }
  }, [])

  const loadTimeline = useCallback(async (record: OpsDossierRecord) => {
    timelineControllerRef.current?.abort()
    const controller = new AbortController()
    timelineControllerRef.current = controller
    setTimelineLoading(true)
    setError(null)
    try {
      const payload = await requestJson<{ record: OpsDossierRecord; events: OpsTimelineEvent[] }>(
        `/api/admin/records/${encodeURIComponent(record.kind)}/${encodeURIComponent(record.id)}/timeline`,
        { signal: controller.signal },
      )
      if (!mountedRef.current || controller.signal.aborted) return
      setTimelineRecord(payload.record)
      setEvents(payload.events)
    } catch (reason) {
      if (!mountedRef.current || controller.signal.aborted) return
      setError(readableApiError(reason, '记录履历暂时不可用，请稍后重试。'))
    } finally {
      if (timelineControllerRef.current === controller) {
        timelineControllerRef.current = null
        if (mountedRef.current && !controller.signal.aborted) setTimelineLoading(false)
      }
    }
  }, [])

  const loadExports = useCallback(async (query: string, page: number) => {
    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(EXPORT_PAGE_SIZE) })
      if (query.trim()) params.set('q', query.trim())
      const payload = await requestJson<{ items: OpsExportItem[]; total: number; page: number }>(`/api/admin/exports?${params.toString()}`, { signal: controller.signal })
      if (!mountedRef.current || controller.signal.aborted) return
      setExportItems(payload.items)
      setExportTotal(payload.total)
      setExportQuery(query.trim())
      if (payload.page !== page) setExportPage(payload.page)
    } catch (reason) {
      if (!mountedRef.current || controller.signal.aborted) return
      setError(readableApiError(reason, '导出记录暂时不可用，请稍后重试。'))
    } finally {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null
        if (mountedRef.current && !controller.signal.aborted) setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      loadControllerRef.current?.abort()
      timelineControllerRef.current?.abort()
      downloadControllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (view !== 'records') return
    if (appliedQuery.trim().length < 4) return
    void loadSearch(appliedQuery)
  }, [view, refreshSeq, appliedQuery, loadSearch])

  useEffect(() => {
    if (view !== 'records' || !selectedKey) {
      setTimelineRecord(null)
      setEvents([])
      return
    }
    const record = records?.find((item) => recordKey(item) === selectedKey)
    if (!record) return
    void loadTimeline(record)
  }, [view, refreshSeq, selectedKey, records, loadTimeline])

  useEffect(() => {
    if (view !== 'exports') return
    void loadExports(exportQuery, exportPage)
  }, [view, refreshSeq, exportQuery, exportPage, loadExports])

  const downloadExport = async (href: string, fileName: string, id: string) => {
    downloadControllerRef.current?.abort()
    const controller = new AbortController()
    downloadControllerRef.current = controller
    setDownloadingId(id)
    setError(null)
    try {
      const result = await requestBlob(href, { signal: controller.signal })
      if (controller.signal.aborted || !mountedRef.current) return
      downloadBlob(result.blob, result.fileName || fileName)
    } catch (reason) {
      if (controller.signal.aborted || !mountedRef.current) return
      setError(readableApiError(reason, '导出文件暂时不可用，请稍后重试。'))
    } finally {
      if (downloadControllerRef.current === controller) {
        downloadControllerRef.current = null
        if (mountedRef.current) setDownloadingId(null)
      }
    }
  }

  const retry = () => {
    if (view === 'exports') void loadExports(exportQuery, exportPage)
    else if (appliedQuery.trim().length >= 4) void loadSearch(appliedQuery)
    else setError(null)
  }

  return <section className="space-y-4">
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="记录履历范围">
      {([{ id: 'records', label: '按记录' }, { id: 'exports', label: '导出文件' }] as const).map((item) => (
        <button key={item.id} type="button" role="tab" aria-selected={view === item.id} onClick={() => setView(item.id)} className={`h-9 rounded-md px-3 text-sm font-semibold ${view === item.id ? 'bg-[#087f68] text-white' : 'border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68]'}`}>{item.label}</button>
      ))}
    </div>
    {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span>{error}</span><button type="button" onClick={retry} title="重试加载" aria-label="重试加载" className="grid size-8 shrink-0 place-items-center rounded-md border border-[#e6aa9c] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button></div>}
    {view === 'records' && <>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); const query = draft.trim(); if (query.length < 4) return; setAppliedQuery(query) }}>
        <label className="sr-only" htmlFor="operations-record-lookup">飞书记录 ID、本地编号或客户名称</label>
        <input id="operations-record-lookup" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="飞书记录 ID、本地编号或客户名称，至少 4 个字符" className="h-10 min-w-[240px] flex-1 rounded-md border border-[#dce5e6] bg-white px-3 text-sm text-[#1f3038] outline-none focus:border-[#8fbcb0]" />
        <UiButton type="submit" disabled={loading || draft.trim().length < 4} variant="primary" size="lg"><Search size={15} />查找</UiButton>
      </form>
      {loading && <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-10 text-center text-sm text-[#607078]">正在查找…</div>}
      {!loading && records && records.length === 0 && <div className="rounded-lg border border-[#dce5e6] bg-white px-4 py-10 text-center text-sm text-[#607078]">没有找到匹配记录</div>}
      {!loading && records && records.length > 0 && <div className="space-y-3">{records.map((record) => {
        const selectedCard = recordKey(record) === selectedKey
        return <article key={recordKey(record)}>
          <button type="button" onClick={() => setSelectedKey(recordKey(record))} className={`w-full rounded-lg border bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.035)] ${selectedCard ? 'border-[#087f68] ring-1 ring-[#087f68]' : 'border-[#dce5e6] hover:border-[#8fbcb0]'}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs text-[#607078]">{record.kindLabel}</p>
                <h3 className="mt-1 text-sm font-semibold text-[#1f3038]">{record.recordId ?? '尚未同步飞书记录 ID'}</h3>
                <p className="mt-1 text-xs text-[#607078]">{record.status}{record.customer ? ` · ${record.customer}` : ''} · 更新于 {formatDateTime(record.updatedAt)}</p>
              </div>
              {record.href ? <Link to={record.href} onClick={(event) => event.stopPropagation()} className="text-sm font-semibold text-[#087f68] hover:underline">打开详情</Link> : <span className="text-xs text-[#607078]">无法打开详情</span>}
            </div>
          </button>
          {selectedCard && <section className="mt-2 rounded-lg border border-[#dce5e6] bg-white p-4">
            <h4 className="text-sm font-semibold text-[#1f3038]">记录履历{timelineRecord?.recordId ? ` · ${timelineRecord.recordId}` : ''}</h4>
            {timelineLoading && events.length === 0 ? <p className="mt-3 text-sm text-[#607078]"><LoadingStatus>正在加载履历...</LoadingStatus></p>
              : events.length === 0 ? <p className="mt-3 text-sm text-[#607078]">这条记录还没有本地履历</p>
                : <ol className="mt-3 space-y-3">{events.map((event) => <li key={`${event.kind}:${event.id}`} className="border-t border-[#edf1f2] pt-3 first:border-t-0 first:pt-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${kindClass(event.kind)}`}>{event.kindLabel}</span>
                    <span className="text-sm text-[#40525b]">{event.typeLabel}</span>
                    {event.statusLabel ? <span className="text-[11px] text-[#607078]">{event.statusLabel}</span> : null}
                    <span className="ml-auto text-xs text-[#607078]">{formatDateTime(event.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-sm text-[#1f3038]">{event.title}</p>
                  {event.detail ? <p className="mt-0.5 text-xs text-[#607078]">{event.detail}</p> : null}
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[#607078]">
                    {event.actorName ? <span>{event.actorName}</span> : null}
                    {event.downloadHref ? <button type="button" onClick={() => void downloadExport(event.downloadHref!, event.title, event.id)} disabled={downloadingId === event.id} className="inline-flex items-center gap-1 font-semibold text-[#087f68] hover:underline disabled:opacity-50"><Download size={12} />下载文件</button> : null}
                  </div>
                </li>)}</ol>}
          </section>}
        </article>
      })}</div>}
    </>}
    {view === 'exports' && <>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setExportPage(1); setExportQuery(exportDraft.trim()) }}>
        <label className="sr-only" htmlFor="operations-export-query">文件名、人员或记录 ID</label>
        <input id="operations-export-query" value={exportDraft} onChange={(event) => setExportDraft(event.target.value)} placeholder="文件名、人员或关联记录 ID" className="h-10 min-w-[240px] flex-1 rounded-md border border-[#dce5e6] bg-white px-3 text-sm outline-none focus:border-[#8fbcb0]" />
        <UiButton type="submit" disabled={loading} variant="primary" size="lg">查询</UiButton>
      </form>
      {loading && exportItems.length === 0 ? <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-10 text-center text-sm text-[#607078]"><LoadingStatus>正在加载导出记录...</LoadingStatus></div> : <section className="rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
        {exportItems.length === 0 ? <div className="px-4 py-10 text-center text-sm text-[#607078]">暂无导出文件</div> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-[#f8fafb] text-xs text-[#607078]"><tr>
          <th className="px-4 py-3 font-medium">时间</th><th className="px-4 py-3 font-medium">文件</th><th className="px-4 py-3 font-medium">人员</th><th className="px-4 py-3 font-medium">关联记录</th><th className="px-4 py-3 font-medium">操作</th>
        </tr></thead><tbody>{exportItems.map((item) => <tr key={item.id} className="border-t border-[#edf1f2]">
          <td className="whitespace-nowrap px-4 py-3 text-xs text-[#607078]">{formatDateTime(item.exportedAt)}</td>
          <td className="px-4 py-3 text-[#40525b]">{item.fileName}<span className="mt-0.5 block text-[11px] text-[#607078]">{item.recordCount} 条合同</span></td>
          <td className="px-4 py-3 text-xs text-[#607078]">{item.actorName ?? '—'}</td>
          <td className="max-w-[240px] px-4 py-3 text-xs text-[#607078]"><span className="block truncate" title={item.relatedRecordIds.join('、')}>{item.relatedRecordIds.join('、') || '—'}</span></td>
          <td className="px-4 py-3">{item.downloadable && item.href
            ? <button type="button" onClick={() => void downloadExport(item.href!, item.fileName, item.id)} disabled={downloadingId === item.id} aria-label={`下载 ${item.fileName}`} className="inline-flex items-center gap-1 text-sm font-semibold text-[#087f68] hover:underline disabled:opacity-50"><Download size={14} />下载</button>
            : <span className="text-xs text-[#607078]">文件已缺失</span>}</td>
        </tr>)}</tbody></table></div>}
        {exportTotal > 0 && <footer className="flex items-center justify-between border-t border-[#edf1f2] px-4 py-2.5"><span className="text-xs text-[#607078]">共 {exportTotal} 条 · 第 {exportPage} / {exportPageCount} 页</span><div className="flex items-center gap-1"><button type="button" aria-label="上一页导出" disabled={exportPage <= 1 || loading} onClick={() => setExportPage((value) => Math.max(1, value - 1))} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={15} /></button><button type="button" aria-label="下一页导出" disabled={exportPage >= exportPageCount || loading} onClick={() => setExportPage((value) => Math.min(exportPageCount, value + 1))} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={15} /></button></div></footer>}
      </section>}
    </>}
  </section>
}
