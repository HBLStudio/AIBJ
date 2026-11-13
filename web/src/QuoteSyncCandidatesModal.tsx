import { useDetailErrorNotification } from './DetailErrorNotifications'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LoadingStatus } from './LoadingStatus'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, Filter, RotateCcw, Search, X } from 'lucide-react'
import { ColumnFilterMenu } from './ReferencePickerModal'
import { columnFilterValueLabel } from './QuoteListColumnFilter'
import { applyReferenceColumnFilter, type ReferenceColumnFilter } from './quote-detail-model'
import { formatBeijingDateTime } from './dateTime'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { columnFilterMenuStyle } from './WorkspaceListControls'
import { quoteSyncCandidatesDescription } from '../../shared/quote-sync'
import { useFocusSearchOnFind } from './focusSearchShortcut'
import { withWorkspaceRecordScope } from './workspaceRecordScope'

type SyncCandidate = {
  recordId: string
  feishuRecordId?: string | null
  businessId?: string | null
  customer: string
  status: string
  description: string
  updatedAt: string
}

type CandidateResponse = {
  candidates?: SyncCandidate[]
  page?: number
  pageSize?: number
  total?: number
  error?: string
}

const PAGE_SIZE = 20
const columns = ['客户', '系统 ID', '多维表格记录 ID', '业务状态', '最后修改', '产品描述'] as const
const defaultFilterFields = [
  { label: '客户', type: 'text' as const, options: [] },
  { label: '系统 ID', type: 'text' as const, options: [] },
  { label: '多维表格记录 ID', type: 'text' as const, options: [] },
  { label: '业务状态', type: 'select' as const, options: ['业务确认', '报价审核', '审核通过', '退回业务'] },
  { label: '最后修改', type: 'text' as const, options: [] },
  { label: '产品描述', type: 'text' as const, options: [] },
]

export const laborSyncCandidateFilterFields = [
  { label: '客户', type: 'text' as const, options: [] },
  { label: '系统 ID', type: 'text' as const, options: [] },
  { label: '多维表格记录 ID', type: 'text' as const, options: [] },
  { label: '业务状态', type: 'select' as const, options: ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单'] },
  { label: '最后修改', type: 'text' as const, options: [] },
  { label: '产品描述', type: 'text' as const, options: [] },
]

export const laborSyncCandidateColumnLabels: Partial<Record<(typeof columns)[number], string>> = {
  客户: 'SKU',
  业务状态: '工费状态',
  产品描述: '生产要求',
}

export const laborSyncCandidatesModalProps = {
  title: '从其他工费同步',
  description: '仅显示相同材质和款式的工费审核记录。可按系统 ID、多维表格记录 ID、SKU 搜索。同步倒模重量（如有）、全部报价明细（含倒模费），并追加报价员备注和有权查看的私密备注。同步后请点击保存。',
  filterFields: laborSyncCandidateFilterFields,
  columnLabels: laborSyncCandidateColumnLabels,
  emptyText: '没有匹配的可同步工费',
  loadingText: '正在加载可同步工费...',
}

export const laborLinkQuoteModalProps = {
  title: '选择关联报价',
  description: '搜索珠宝报价并关联到当前工费。可按记录 ID、SKU、客户或产品描述搜索。选错了再点顶栏关联报价 ID 即可更换。',
  filterFields: defaultFilterFields,
  columnLabels: { 客户: 'SKU' } as const,
  emptyText: '没有匹配的珠宝报价',
  loadingText: '正在加载珠宝报价...',
  selectErrorFallback: '关联报价失败',
  closeAriaLabel: '关闭选择关联报价',
}

export function QuoteSyncCandidatesModal({ scope, quoteId, onSelect, onClose, excludedRecordIds = [], title = '从其他报价同步', description = quoteSyncCandidatesDescription(), candidatesPath, filterFields = defaultFilterFields, columnLabels = {}, emptyText = '没有匹配的可同步报价', loadingText = '正在加载可同步报价...', selectErrorFallback = '创建同步草稿失败', closeAriaLabel = '关闭同步报价', sourceControls }: {
  scope?: string
  quoteId: string
  onSelect: (sourceRecordId: string) => Promise<void>
  onClose: () => void
  excludedRecordIds?: string[]
  title?: string
  description?: string
  candidatesPath?: string
  sourceControls?: (busy: boolean) => ReactNode
  filterFields?: typeof defaultFilterFields
  columnLabels?: Partial<Record<(typeof columns)[number], string>>
  emptyText?: string
  loadingText?: string
  selectErrorFallback?: string
  closeAriaLabel?: string
}) {
  const [candidates, setCandidates] = useState<SyncCandidate[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [columnFilters, setColumnFilters] = useState<ReferenceColumnFilter[]>([])
  const [sortField, setSortField] = useState('最后修改')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc')
  const [openFilter, setOpenFilter] = useState<{ column: string; rect: DOMRect } | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectingId, setSelectingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const notificationErrors = useDetailErrorNotification(error, '同步报价操作失败')
  const [reloadKey, setReloadKey] = useState(0)
  const dialogRef = useRef<HTMLElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useFocusSearchOnFind(searchRef)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const selectingRef = useRef(false)
  const excludedRecordIdsKey = excludedRecordIds.join('\n')
  const excludedRecordIdsJson = useMemo(() => excludedRecordIdsKey ? JSON.stringify(excludedRecordIdsKey.split('\n')) : '', [excludedRecordIdsKey])
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const columnLabel = (column: string) => columnLabels[column as (typeof columns)[number]] ?? column
  const openFilterMeta = useMemo(() => openFilter ? filterFields.find((item) => item.label === openFilter.column) : undefined, [filterFields, openFilter])
  const openFilterStyle = openFilter ? columnFilterMenuStyle(openFilter.rect) : undefined

  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => { selectingRef.current = selectingId !== null }, [selectingId])
  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    searchRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const filterMenu = target?.closest<HTMLElement>('[data-sync-filter-menu]')
      if (event.key === 'Escape') {
        if (filterMenu) {
          event.preventDefault()
          setOpenFilter(null)
        } else if (!selectingRef.current) {
          event.preventDefault()
          onCloseRef.current()
        }
        return
      }
      if (event.key !== 'Tab') return
      const scope = filterMenu ?? dialogRef.current
      const focusable = Array.from(scope?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      if (!focusable.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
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
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), sortField, sortDirection })
    if (search.trim()) params.set('query', search.trim())
    if (columnFilters.length) params.set('columnFilters', JSON.stringify(columnFilters))
    if (excludedRecordIdsJson) params.set('excludedRecordIds', excludedRecordIdsJson)
    setLoading(true)
    setError(null)
    setCandidates([])
    setTotal(0)
    const path = candidatesPath ?? `/api/quotes/${encodeURIComponent(quoteId)}/sync-candidates`
    void requestJson<CandidateResponse>(withWorkspaceRecordScope(`${path}${path.includes('?') ? '&' : '?'}${params.toString()}`, scope), { signal: controller.signal })
      .then((body) => {
        if (controller.signal.aborted) return
        setCandidates(body?.candidates ?? [])
        setTotal(body?.total ?? 0)
      })
      .catch((reason) => {
        if (controller.signal.aborted || (reason instanceof DOMException && reason.name === 'AbortError')) return
        setError(readableApiError(reason, '加载可同步报价失败'))
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [scope, candidatesPath, columnFilters, excludedRecordIdsJson, page, quoteId, reloadKey, search, sortDirection, sortField])

  const updateFilters = (next: ReferenceColumnFilter[]) => {
    setLoading(true)
    setCandidates([])
    setTotal(0)
    setPage(1)
    setColumnFilters(next)
  }

  const updateSort = (field: string, direction: 'asc' | 'desc') => {
    setLoading(true)
    setCandidates([])
    setTotal(0)
    setPage(1)
    setSortField(field)
    setSortDirection(direction)
  }

  const updateSearch = (value: string) => {
    setLoading(true)
    setCandidates([])
    setTotal(0)
    setPage(1)
    setSearch(value)
  }

  const updatePage = (next: number) => {
    setLoading(true)
    setCandidates([])
    setTotal(0)
    setPage(next)
  }

  const selectCandidate = async (recordId: string) => {
    setSelectingId(recordId)
    setError(null)
    try {
      await onSelect(recordId)
      onClose()
    } catch (reason) {
      setError(readableApiError(reason, selectErrorFallback))
    } finally {
      setSelectingId(null)
    }
  }

  return createPortal(
    <div className="ui-overlay fixed inset-0 z-[60] flex items-center justify-center p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !selectingId) onClose() }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="quote-sync-title" className="ui-dialog flex max-h-[min(800px,calc(100vh-32px))] w-full max-w-[1240px] flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#e5ebec] px-5 py-4">
          <div>
            <h2 id="quote-sync-title" className="text-base font-semibold text-[#1f3038]">{title}</h2>
            <p className="mt-1 text-xs text-[#607078]">{description}</p>
          </div>
          <button type="button" aria-label={closeAriaLabel} title="关闭" disabled={Boolean(selectingId)} onClick={onClose} className="grid size-9 place-items-center rounded-md border border-[#dce5e6] text-[#607078] hover:bg-[#f4f7f6] disabled:opacity-50"><X size={17} /></button>
        </header>
        <div className="border-b border-[#edf1f2] px-5 py-3">
          {sourceControls?.(Boolean(selectingId))}
          <label className="relative block max-w-xl">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#607078]" />
            <input ref={searchRef} value={search} onChange={(event) => updateSearch(event.target.value)} placeholder="搜索系统 ID、多维表格记录 ID、SKU 等" aria-label="搜索候选报价" className="h-10 w-full rounded-md border border-[#dce5e6] bg-[#f8fafb] pl-9 pr-3 text-sm text-[#2a3c45] outline-none focus:border-[#8fbcb0] focus:ring-2 focus:ring-[#d8eee7]" />
          </label>
          {columnFilters.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#607078]" aria-label="已应用列筛选"><span>已应用筛选：</span>{columnFilters.map((columnFilter) => { const filterLabel = `${columnLabel(columnFilter.field)}：${columnFilterValueLabel(columnFilter, filterFields.find((item) => item.label === columnFilter.field)?.type)}`; return <button key={columnFilter.field} type="button" title={`清除${filterLabel}`} onClick={() => updateFilters(columnFilters.filter((item) => item.field !== columnFilter.field))} className="inline-flex items-center gap-1 rounded border border-[#b9d8cf] bg-[#eef8f5] px-2 py-1 text-[#087f68]">{filterLabel}<X size={12} /></button> })}<button type="button" onClick={() => updateFilters([])} className="rounded px-1.5 py-1 text-[#a94a36] hover:bg-[#fff7f5]">清除筛选</button></div>}
        </div>
        <div data-candidate-table-scroller className="min-h-0 flex-1 overflow-auto px-5 pb-5" onScroll={() => setOpenFilter(null)}>
          {loading && <div className="py-12 text-center text-sm text-muted"><LoadingStatus>{loadingText}</LoadingStatus></div>}
          {!loading && error && <div role={notificationErrors ? undefined : "alert"} className="flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-3 text-sm text-[#a94a36]">{!notificationErrors && <span className="min-w-0 break-words">{error}</span>}<button type="button" aria-label="重试加载可同步报价" title="重试加载可同步报价" onClick={() => setReloadKey((current) => current + 1)} className="grid size-8 shrink-0 place-items-center rounded-md border border-[#e5b2a6] text-[#a94a36] hover:bg-[#ffebe6]"><RotateCcw size={15} /></button></div>}
          {!loading && !error && candidates.length === 0 && <div className="rounded-md border border-dashed border-[#dce5e6] px-4 py-12 text-center text-sm text-[#607078]"><p>{emptyText}</p><div className="mt-3 flex justify-center gap-2"><button type="button" disabled={columnFilters.length === 0} onClick={() => updateFilters([])} className="h-8 rounded border border-[#dce5e6] px-2 text-xs text-[#607078] hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50">清除筛选</button><button type="button" onClick={() => setReloadKey((current) => current + 1)} className="h-8 rounded border border-[#dce5e6] px-2 text-xs text-[#607078] hover:bg-[#f4f7f6]">重新加载</button></div></div>}
          {!loading && !error && candidates.length > 0 && <table className="min-w-[1100px] w-full table-fixed border-separate border-spacing-0 text-left text-[13px] text-[#40525b]"><colgroup><col className="w-[64px]" /><col className="w-[150px]" /><col className="w-[150px]" /><col className="w-[190px]" /><col className="w-[130px]" /><col className="w-[180px]" /><col /><col className="w-[72px]" /></colgroup><thead className="text-xs font-semibold text-[#607078]"><tr><th scope="col" className="sticky top-0 z-[3] border-b border-[#e5ebec] bg-[#f8fafb] px-3 py-3">序号</th>{columns.map((column) => { const selectedFilter = columnFilters.find((item) => item.field === column); const active = Boolean(selectedFilter) || sortField === column; const label = columnLabel(column); return <th key={column} scope="col" className="sticky top-0 z-[3] border-b border-[#e5ebec] bg-[#f8fafb] px-3 py-2"><div className="inline-flex items-center gap-[5px]"><span>{label}</span><button type="button" aria-label={`筛选${label}`} title={`筛选${label}`} onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setOpenFilter((current) => current?.column === column ? null : { column, rect }) }} className={`grid size-7 shrink-0 place-items-center rounded ${active ? 'bg-[#eaf8f3] text-[#087f68]' : 'text-[#8a979d] hover:bg-[#eef8f5] hover:text-[#087f68]'}`}><Filter size={13} /></button></div></th> })}<th scope="col" className="sticky top-0 z-[3] border-b border-[#e5ebec] bg-[#f8fafb] px-3 py-3">选择</th></tr></thead><tbody>{candidates.map((candidate, index) => <tr key={candidate.recordId} className="border-b border-[#edf1f2] last:border-b-0 hover:bg-[#f8fbfa]"><td className="px-3 py-3 align-top text-[#607078]">{(page - 1) * PAGE_SIZE + index + 1}</td><td className="break-words px-3 py-3 align-top">{candidate.customer || '未填写'}</td><td className="break-all px-3 py-3 align-top font-mono text-xs">{candidate.businessId || '—'}</td><td className="break-all px-3 py-3 align-top font-mono text-xs">{candidate.feishuRecordId || '—'}</td><td className="px-3 py-3 align-top">{candidate.status || '—'}</td><td className="px-3 py-3 align-top whitespace-nowrap">{formatBeijingDateTime(candidate.updatedAt)}</td><td className="break-words px-3 py-3 align-top">{candidate.description || '—'}</td><td className="px-3 py-3 align-top"><button type="button" aria-label={`选择${candidate.businessId || candidate.feishuRecordId || candidate.recordId}`} title="选择此报价" disabled={Boolean(selectingId)} onClick={() => void selectCandidate(candidate.recordId)} className="grid size-8 place-items-center rounded-md bg-[#087f68] text-white hover:bg-[#066b58] disabled:cursor-not-allowed disabled:opacity-50">{selectingId === candidate.recordId ? <span className="size-4 animate-spin rounded-full border-2 border-white/35 border-t-white" /> : <Check size={16} />}</button></td></tr>)}</tbody></table>}
          {!loading && !error && total > 0 && <div className="mt-4 flex items-center justify-between border-t border-[#edf1f2] pt-3 text-xs text-[#607078]"><span>共 {total} 条 · 第 {page} / {totalPages} 页</span><div className="flex items-center gap-2"><button type="button" aria-label="上一页" disabled={page <= 1} onClick={() => updatePage(page - 1)} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={14} /></button><button type="button" aria-label="下一页" disabled={page >= totalPages} onClick={() => updatePage(page + 1)} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={14} /></button></div></div>}
        </div>
      </section>
      {openFilter && createPortal(<div data-sync-filter-menu><ColumnFilterMenu field={openFilter.column} filterField={openFilterMeta} selectedFilter={columnFilters.find((item) => item.field === openFilter.column)} sortField={sortField} style={openFilterStyle} onFilter={(filter) => updateFilters(applyReferenceColumnFilter(columnFilters, openFilter.column, filter))} onSort={(direction) => updateSort(direction ? openFilter.column : '最后修改', direction ?? 'desc')} onClose={() => setOpenFilter(null)} /></div>, document.body)}
    </div>,
    document.body,
  )
}
