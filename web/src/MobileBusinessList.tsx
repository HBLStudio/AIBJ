import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, CircleAlert, FileText, Gem, Plus, RefreshCw, Search } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router'
import { LoadingStatus } from './LoadingStatus'
import { FieldSelect } from './FieldSelect'
import { StatusBadge } from './StatusBadge'
import { UiButton } from './UiButton'
import { QuoteCreateDialog } from './QuoteCreateDialog'
import type { QuoteRow } from './quoteTypes'
import { displayContractStatus, type ContractListRecord } from './contractTypes'
import type { LaborListRecord } from './laborTypes'
import { useMobileWorkspaceListData } from './useMobileWorkspaceListData'
import { withWorkspaceRecordScope } from './workspaceRecordScope'
import { useWorkspaceSearch } from './useWorkspaceSearch'
import { HighlightedText, SearchHighlightProvider } from './SearchHighlight'
import { normalizeWorkspaceSearchScope, workspaceSearchScopeOptions } from '../../shared/workspace-search'
import { CONTRACT_PENDING_CHANGE_LABEL } from '../../shared/contract-export-access'
import { displayLaborStatus, displayQuoteStatus } from '../../shared/workspace-status-labels'
import { CONTRACT_LIST_ENDPOINT } from './contractListRequest'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { DocumentHistoryButton } from './DocumentHistoryButton'

type MobileWorkspace = 'quotation' | 'labor' | 'contract'
type MobileRecord = QuoteRow | LaborListRecord | ContractListRecord

const workspaceConfig: Record<MobileWorkspace, { title: string; searchPlaceholder: string; empty: string; statuses: Array<{ value: string; label: string }>; endpoint: string }> = {
  quotation: {
    title: '报价管理',
    searchPlaceholder: '搜单据编号、SKU、客户',
    empty: '当前没有符合条件的报价记录。',
    statuses: [{ value: 'all', label: '全部' }, { value: '业务确认', label: '业务审核中' }, { value: '报价审核', label: '报价核算中' }, { value: '审核通过', label: '报价已通过' }, { value: '退回业务', label: '退回提交' }],
    endpoint: '/api/quotes',
  },
  labor: {
    title: '工费管理',
    searchPlaceholder: '搜单据编号、SKU、供应商',
    empty: '当前没有符合条件的工费记录。',
    statuses: [{ value: '', label: '全部' }, { value: '报价处理', label: '工费核算中' }, { value: '老板审核', label: '工费终审中' }, { value: '审核通过', label: '工费已通过' }, { value: '退回报价', label: '已退回核算' }, { value: '退回跟单', label: '已退回跟单' }],
    endpoint: '/api/labor-fee-confirmations',
  },
  contract: {
    title: '合同管理',
    searchPlaceholder: '搜单据编号、SKU、供应商',
    empty: '当前没有符合条件的合同记录。',
    statuses: [{ value: '', label: '全部' }, { value: '未下发', label: '待下发' }, { value: '已下发', label: '已下发' }, { value: '已变更', label: '变更待下发' }, { value: '已变更已下发', label: '变更已重发' }, { value: '已撤回', label: CONTRACT_PENDING_CHANGE_LABEL }, { value: '已作废', label: '已作废' }],
    endpoint: CONTRACT_LIST_ENDPOINT,
  },
}

export function MobileBusinessList({ workspace, canCreateQuote = false, canViewTestRecords = false }: { workspace: MobileWorkspace; canCreateQuote?: boolean; canViewTestRecords?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const config = workspaceConfig[workspace]
  const initialQuery = useMemo(() => new URLSearchParams(location.search).get('query') ?? '', [location.search])
  const [query, setQuery] = useState(initialQuery)
  const [searchScope, setSearchScope] = useState(() => normalizeWorkspaceSearchScope(workspace, new URLSearchParams(location.search).get('searchScope')))
  const [status, setStatus] = useState(() => new URLSearchParams(location.search).get('status') ?? (workspace === 'quotation' ? 'all' : ''))
  const [storedScope, setStoredScope] = useState(() => canViewTestRecords && new URLSearchParams(location.search).get('scope') === 'test' ? 'test' : '')
  const scope = canViewTestRecords ? storedScope : ''
  const [page, setPage] = useState(1)
  const commitQuery = useCallback((value: string) => { setQuery(value); setPage(1) }, [])
  const search = useWorkspaceSearch(query, commitQuery, 240)
  const [reloadKey, setReloadKey] = useState(0)
  const [newQuoteOpen, setNewQuoteOpen] = useState(false)
  const showQuoteCreate = workspace === 'quotation' && canCreateQuote
  const { records, total, testTotal, loading, error } = useMobileWorkspaceListData<MobileRecord>({
    endpoint: config.endpoint, title: config.title, quotation: workspace === 'quotation', page, query, searchScope, status, scope, reloadKey,
  })

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (scope) params.set('scope', scope); else params.delete('scope')
    if (query) params.set('query', query); else params.delete('query')
    if (searchScope && searchScope !== 'all') params.set('searchScope', searchScope); else params.delete('searchScope')
    if (status && status !== 'all') params.set('status', status); else params.delete('status')
    const search = params.size ? '?' + params : ''
    if (search !== location.search) navigate({ pathname: location.pathname, search }, { replace: true, state: location.state })
  }, [location.pathname, location.search, location.state, navigate, query, searchScope, scope, status])

  const changeScope = (next: string) => {
    setStoredScope(canViewTestRecords && next === 'test' ? 'test' : '')
    setStatus(workspace === 'quotation' ? 'all' : '')
    setPage(1)
  }

  const hasMore = records.length < total
  const openRecord = (record: MobileRecord) => {
    const id = recordKey(workspace, record)
    if (!id) return
    navigate(withWorkspaceRecordScope(detailPath(workspace, id), scope), { state: { returnTo: `${location.pathname}${location.search}` } })
  }

  return <section aria-label={config.title} className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col overflow-y-auto overscroll-contain pb-[max(16px,env(safe-area-inset-bottom))]">
    <div className="sticky top-0 z-10 bg-canvas pb-3">
      <div className="mb-3 flex items-center justify-between gap-3"><h1 className="text-xl font-semibold text-ink">{config.title}</h1><UiButton aria-label={`刷新${config.title}`} icon={RefreshCw} disabled={loading} className="min-h-11" onClick={() => { setPage(1); setReloadKey((value) => value + 1) }}>刷新</UiButton></div>
      {showQuoteCreate && <UiButton variant="primary" icon={Plus} className="mb-3 min-h-11 w-full" onClick={() => setNewQuoteOpen(true)}>新建报价</UiButton>}
      <div className="flex h-12 min-w-0 items-center gap-1.5 rounded-control border border-border-strong bg-surface pr-2.5 pl-1 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/15">
        <FieldSelect ariaLabel="搜索范围" variant="search-scope" includeEmpty={false} value={searchScope} options={workspaceSearchScopeOptions(workspace)} onChange={(value) => { if (value === searchScope) return; setSearchScope(value); if (query.trim()) setPage(1) }} />
        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />
        <Search size={18} aria-hidden="true" className="shrink-0 text-muted" />
        <input type="search" aria-label={`搜索${config.title}`} value={search.draftQuery} onChange={(event) => search.setDraftQuery(event.target.value)} onCompositionStart={search.onCompositionStart} onCompositionEnd={(event) => search.onCompositionEnd(event.currentTarget.value)} onKeyDown={search.onKeyDown} placeholder={config.searchPlaceholder} className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none" />
      </div>
      {canViewTestRecords && <div role="group" aria-label="资料范围" className="mt-3 grid grid-cols-2 gap-2">{[{ value: '', label: '全部' }, { value: 'test', label: `测试数据 ${testTotal ?? '—'}` }].map(item => <button key={item.value} type="button" aria-pressed={scope === item.value} onClick={() => { if (scope !== item.value) changeScope(item.value) }} className={`min-h-11 rounded-control px-3 text-sm font-medium ${scope === item.value ? 'bg-brand text-white' : 'border border-border bg-surface text-muted'}`}>{item.label}</button>)}</div>}
      <div className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="流程状态">{config.statuses.map((item) => <button key={item.value || 'all'} type="button" aria-pressed={status === item.value} onClick={() => { if (status !== item.value) { setStatus(item.value); setPage(1) } }} className={`min-h-11 shrink-0 rounded-control px-3 text-sm font-medium ${status === item.value ? 'bg-brand text-white' : 'border border-border bg-surface text-muted hover:border-brand/50 hover:text-brand'}`}>{canViewTestRecords && item.label === '全部' ? '全部流程' : item.label}</button>)}</div>
    </div>
    {error && <div role="alert" className="mb-3 flex items-start gap-2 rounded-control border border-danger-border bg-danger-surface p-3 text-sm text-danger"><CircleAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" /><div className="min-w-0 flex-1"><p>{workspace === 'contract' ? workspaceRefreshMessage(error, records.length > 0) : error}</p><UiButton className="mt-2 min-h-11" onClick={() => { if (workspace !== 'contract' || !records.length) setPage(1); setReloadKey((value) => value + 1) }}>重试</UiButton></div></div>}
    <p role="status" aria-live="polite" className="mb-3 text-xs text-muted">{loading && !records.length ? <LoadingStatus>正在加载{config.title}…</LoadingStatus> : `共 ${total} 条记录`}</p>
    <SearchHighlightProvider query={query} scope={searchScope} module={workspace}>
      <ul aria-label={`${config.title}列表`} aria-busy={loading} className="space-y-3">{records.map((record) => <MobileRecordCard key={recordKey(workspace, record)} workspace={workspace} record={record} onOpen={() => openRecord(record)} />)}</ul>
    </SearchHighlightProvider>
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
  const localId = workspace === 'quotation' ? (record as QuoteRow).localId : (record as LaborListRecord | ContractListRecord).id
  return <li className="relative overflow-hidden rounded-panel border border-border bg-surface shadow-card"><button type="button" onClick={onOpen} className="block w-full p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus active:bg-brand-surface"><div className="flex min-w-0 items-start gap-3"><div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-card bg-brand-surface text-brand">{image ? <img src={image} alt="产品图" loading="lazy" decoding="async" className="size-full object-contain" /> : <Gem size={25} aria-hidden="true" />}</div><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><h2 className="min-w-0 break-words text-base font-semibold leading-6 text-ink"><HighlightedText text={title} field={workspace === 'quotation' ? 'description' : 'sku'} /></h2><ArrowRight size={18} className="mt-1 shrink-0 text-brand" aria-hidden="true" /></div><p className="mt-1 break-all font-mono text-xs text-muted"><HighlightedText text={id} field="recordId" /></p>{status && <div className="mt-2"><StatusBadge status={status}>{status}</StatusBadge></div>}</div></div><dl className={`mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs leading-5 text-muted ${localId ? 'pr-11' : ''}`}>{recordMeta(workspace, record).map((item) => <div key={item.label} className="min-w-0"><dt>{item.label}</dt><dd className="truncate text-text" title={item.value}>{item.field && item.value !== '—' ? <HighlightedText text={item.value} field={item.field} /> : (item.value || '—')}</dd></div>)}</dl></button>
    {localId && <div className="absolute right-2 bottom-2"><DocumentHistoryButton touch record={{ kind: workspace, id: localId, businessId: record.businessId ?? null }} historyId={id} /></div>}
  </li>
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
  if (workspace === 'quotation') return displayQuoteStatus((record as QuoteRow).status)
  if (workspace === 'labor') return displayLaborStatus((record as LaborListRecord).laborStatus)
  const status = (record as ContractListRecord).contractStatus
  return displayContractStatus(status)
}

function recordMeta(workspace: MobileWorkspace, record: MobileRecord): Array<{ label: string; value: string; field?: string }> {
  if (workspace === 'quotation') {
    const quote = record as QuoteRow
    return [
      { label: 'SKU', value: quote.sku || '—', field: 'sku' },
      { label: '客户', value: quote.customer || '—', field: 'customer' },
      { label: '材质', value: quote.material || '—', field: 'material' },
    ]
  }
  if (workspace === 'labor') {
    const labor = record as LaborListRecord
    return [
      { label: '供应商', value: labor.supplierName || '—', field: 'supplier' },
      { label: '数量', value: labor.quantity || '—' },
      { label: '工费类型', value: labor.laborType || '—' },
    ]
  }
  const contract = record as ContractListRecord
  return [
    { label: '供应商', value: contract.supplierName || '—', field: 'supplier' },
    { label: '采购员', value: contract.purchaser?.name || '—', field: 'purchaser' },
    { label: '数量', value: contract.quantity || '—' },
  ]
}

