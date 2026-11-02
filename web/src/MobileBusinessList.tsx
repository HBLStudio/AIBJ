import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, CircleAlert, FileText, Gem, Plus, RefreshCw, Search } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { LoadingStatus } from './LoadingStatus'
import { StatusBadge } from './StatusBadge'
import { UiButton } from './UiButton'
import { QuoteCreateDialog } from './QuoteCreateDialog'
import type { QuoteRow } from './quoteTypes'
import type { ContractListRecord } from './contractTypes'
import type { LaborListRecord } from './laborTypes'
import { workspaceListSearchParams } from './WorkspaceListControls'

type MobileWorkspace = 'quotation' | 'labor' | 'contract'
type MobileRecord = QuoteRow | LaborListRecord | ContractListRecord

const workspaceConfig: Record<MobileWorkspace, { title: string; searchPlaceholder: string; empty: string; statuses: Array<{ value: string; label: string }>; endpoint: string }> = {
  quotation: {
    title: '报价工作台',
    searchPlaceholder: '搜记录、SKU、客户',
    empty: '当前没有符合条件的报价记录。',
    statuses: [{ value: 'all', label: '全部' }, { value: '业务确认', label: '业务确认' }, { value: '报价审核', label: '报价审核' }, { value: '审核通过', label: '审核通过' }, { value: '退回业务', label: '退回业务' }],
    endpoint: '/api/quotes',
  },
  labor: {
    title: '工费审核',
    searchPlaceholder: '搜记录、SKU、供应商',
    empty: '当前没有符合条件的工费记录。',
    statuses: [{ value: '', label: '全部' }, { value: '报价处理', label: '报价处理' }, { value: '老板审核', label: '老板审核' }, { value: '审核通过', label: '审核通过' }, { value: '退回报价', label: '退回报价' }],
    endpoint: '/api/labor-fee-confirmations',
  },
  contract: {
    title: '合同下单',
    searchPlaceholder: '搜记录、SKU、供应商',
    empty: '当前没有符合条件的合同记录。',
    statuses: [{ value: '', label: '全部' }, { value: '未下发', label: '未下发' }, { value: '已下发', label: '已下发' }, { value: '已变更', label: '已变更' }, { value: '已撤回', label: '已撤回' }],
    endpoint: '/api/supplier-contracts',
  },
}

export function MobileBusinessList({ workspace, canCreateQuote = false }: { workspace: MobileWorkspace; canCreateQuote?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const config = workspaceConfig[workspace]
  const initialQuery = useMemo(() => new URLSearchParams(location.search).get('query') ?? '', [location.search])
  const [query, setQuery] = useState(initialQuery)
  const [status, setStatus] = useState(() => new URLSearchParams(location.search).get('status') ?? (workspace === 'quotation' ? 'all' : ''))
  const [page, setPage] = useState(1)
  const [records, setRecords] = useState<MobileRecord[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [newQuoteOpen, setNewQuoteOpen] = useState(false)
  const showQuoteCreate = workspace === 'quotation' && canCreateQuote
  const searchKey = `${workspace}:${query.trim()}:${status}`

  useEffect(() => {
    const controller = new AbortController()
    const currentPage = page
    setLoading(true)
    if (currentPage === 1) setError(null)
    const timer = window.setTimeout(() => {
      const params = workspace === 'quotation'
        ? new URLSearchParams({ page: String(currentPage), pageSize: '20', query: query.trim(), status })
        : workspaceListSearchParams({ page: currentPage, pageSize: 20, query: query.trim(), status, filters: [], sort: null })
      void requestJson<Record<string, unknown>>(`${config.endpoint}?${params.toString()}`, { signal: controller.signal })
        .then((payload) => {
          if (controller.signal.aborted) return
          const raw = workspace === 'quotation' ? payload.quotes : payload.records
          const nextRecords = Array.isArray(raw) ? raw as MobileRecord[] : []
          const nextTotal = typeof payload.total === 'number' ? payload.total : nextRecords.length
          setRecords((current) => currentPage === 1 ? nextRecords : [...current, ...nextRecords.filter((item) => !current.some((existing) => recordKey(workspace, existing) === recordKey(workspace, item)))])
          setTotal(nextTotal)
          setError(null)
        })
        .catch((cause) => { if (!controller.signal.aborted) setError(readableApiError(cause, `${config.title}加载失败，请稍后重试。`)) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, query.trim() ? 240 : 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [config.endpoint, config.title, page, query, reloadKey, searchKey, status, workspace])

  const hasMore = records.length < total
  const openRecord = (record: MobileRecord) => {
    const id = recordKey(workspace, record)
    if (!id) return
    navigate(detailPath(workspace, id), { state: { returnTo: `${location.pathname}${location.search}` } })
  }

  return <section aria-label={config.title} className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col overflow-y-auto overscroll-contain pb-[max(16px,env(safe-area-inset-bottom))]">
    <div className="sticky top-0 z-10 bg-canvas pb-3">
      <div className="mb-3 flex items-center justify-between gap-3"><h1 className="text-xl font-semibold text-ink">{config.title}</h1><UiButton aria-label={`刷新${config.title}`} icon={RefreshCw} disabled={loading} className="min-h-11" onClick={() => { setPage(1); setReloadKey((value) => value + 1) }}>刷新</UiButton></div>
      {showQuoteCreate && <UiButton variant="primary" icon={Plus} className="mb-3 min-h-11 w-full" onClick={() => setNewQuoteOpen(true)}>新建报价</UiButton>}
      <label className="relative block"><Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 text-muted" /><input type="search" aria-label={`搜索${config.title}`} value={query} onChange={(event) => { setQuery(event.target.value); setPage(1) }} placeholder={config.searchPlaceholder} className="h-12 w-full min-w-0 rounded-control border border-border-strong bg-surface pl-10 pr-3 text-base text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15" /></label>
      <div className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="流程状态">{config.statuses.map((item) => <button key={item.value || 'all'} type="button" aria-pressed={status === item.value} onClick={() => { setStatus(item.value); setPage(1) }} className={`min-h-11 shrink-0 rounded-control px-3 text-sm font-medium ${status === item.value ? 'bg-brand text-white' : 'border border-border bg-surface text-muted hover:border-brand/50 hover:text-brand'}`}>{item.label}</button>)}</div>
    </div>
    {error && <div role="alert" className="mb-3 flex items-start gap-2 rounded-control border border-danger-border bg-danger-surface p-3 text-sm text-danger"><CircleAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" /><div className="min-w-0 flex-1"><p>{error}</p><UiButton className="mt-2 min-h-11" onClick={() => { setPage(1); setReloadKey((value) => value + 1) }}>重试</UiButton></div></div>}
    <p role="status" aria-live="polite" className="mb-3 text-xs text-muted">{loading && !records.length ? <LoadingStatus>正在加载{config.title}…</LoadingStatus> : `共 ${total} 条记录`}</p>
    <ul aria-label={`${config.title}列表`} aria-busy={loading} className="space-y-3">{records.map((record) => <MobileRecordCard key={recordKey(workspace, record)} workspace={workspace} record={record} onOpen={() => openRecord(record)} />)}</ul>
    {!loading && !error && !records.length && <div className="rounded-panel border border-dashed border-border bg-surface px-5 py-12 text-center"><FileText size={32} aria-hidden="true" className="mx-auto mb-3 text-subtle" /><p className="font-medium text-text">{query.trim() || status ? '没有匹配的记录' : config.empty}</p><p className="mt-2 text-sm text-muted">可以清空搜索或切换流程状态后重试。</p></div>}
    {hasMore && <UiButton className="mt-4 min-h-12 w-full shrink-0" disabled={loading || Boolean(error)} onClick={() => setPage((value) => value + 1)}>加载更多</UiButton>}
    {showQuoteCreate && newQuoteOpen && <QuoteCreateDialog onClose={() => setNewQuoteOpen(false)} onCreated={() => { setPage(1); setReloadKey((value) => value + 1) }} />}
  </section>
}

function MobileRecordCard({ workspace, record, onOpen }: { workspace: MobileWorkspace; record: MobileRecord; onOpen: () => void }) {
  const image = recordImage(record)
  const title = recordTitle(workspace, record)
  const id = recordKey(workspace, record)
  const status = recordStatus(workspace, record)
  return <li className="overflow-hidden rounded-panel border border-border bg-surface shadow-card"><button type="button" onClick={onOpen} className="block w-full p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus active:bg-brand-surface"><div className="flex min-w-0 items-start gap-3"><div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-card bg-brand-surface text-brand">{image ? <img src={image} alt="产品图" loading="lazy" decoding="async" className="size-full object-contain" /> : <Gem size={25} aria-hidden="true" />}</div><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><h2 className="min-w-0 break-words text-base font-semibold leading-6 text-ink">{title}</h2><ArrowRight size={18} className="mt-1 shrink-0 text-brand" aria-hidden="true" /></div><p className="mt-1 break-all font-mono text-xs text-muted">{id}</p>{status && <div className="mt-2"><StatusBadge status={status}>{status}</StatusBadge></div>}</div></div><dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs leading-5 text-muted">{recordMeta(workspace, record).map((item) => <div key={item.label} className="min-w-0"><dt>{item.label}</dt><dd className="truncate text-text" title={item.value}>{item.value || '—'}</dd></div>)}</dl></button></li>
}

function recordKey(workspace: MobileWorkspace, record: MobileRecord) {
  if (workspace === 'quotation') {
    const quote = record as QuoteRow
    return quote.businessId || quote.feishuRecordId || quote.localId || ''
  }
  const queue = record as LaborListRecord | ContractListRecord
  return queue.businessId || queue.feishuRecordId || queue.id
}

function detailPath(workspace: MobileWorkspace, id: string) {
  return workspace === 'quotation' ? `/quotes/${encodeURIComponent(id)}` : workspace === 'labor' ? `/labor-fee/${encodeURIComponent(id)}` : `/supplier-contracts/${encodeURIComponent(id)}`
}

function recordTitle(workspace: MobileWorkspace, record: MobileRecord) {
  if (workspace === 'quotation') {
    const quote = record as QuoteRow
    return quote.item || quote.sku || '未填写产品'
  }
  const queue = record as LaborListRecord | ContractListRecord
  return queue.sku || [queue.material, queue.style].filter(Boolean).join('·') || '未填写 SKU'
}

function recordImage(record: MobileRecord) { return 'image' in record && typeof record.image === 'string' ? record.image : null }

function recordStatus(workspace: MobileWorkspace, record: MobileRecord) {
  if (workspace === 'quotation') return (record as QuoteRow).status
  return workspace === 'labor' ? (record as LaborListRecord).laborStatus : (record as ContractListRecord).contractStatus
}

function recordMeta(workspace: MobileWorkspace, record: MobileRecord) {
  if (workspace === 'quotation') {
    const quote = record as QuoteRow
    return [
      { label: 'SKU', value: quote.sku || '—' },
      { label: '客户', value: quote.customer || '—' },
      { label: '材质', value: quote.material || '—' },
  ]
  }
  if (workspace === 'labor') {
    const labor = record as LaborListRecord
    return [
      { label: '供应商', value: labor.supplierName || '—' },
      { label: '数量', value: labor.quantity || '—' },
      { label: '工费类型', value: labor.laborType || '—' },
    ]
  }
  const contract = record as ContractListRecord
  return [
    { label: '供应商', value: contract.supplierName || '—' },
    { label: '采购员', value: contract.purchaser?.name || '—' },
    { label: '数量', value: contract.quantity || '—' },
  ]
}

