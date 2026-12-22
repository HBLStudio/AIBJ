import { useEffect, useRef, useState } from 'react'
import { Camera, CheckCircle2, ChevronRight, Gem, RefreshCw, Search, X } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { PRODUCTION_MEDIA_KINDS, type ProductionMediaKind, type ProductionMediaTask, type ProductionMediaTaskResponse } from '../../shared/production-media-tasks'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { LoadingStatus } from './LoadingStatus'
import { UiButton } from './UiButton'
import { withWorkspaceRecordScope } from './workspaceRecordScope'
import { HighlightedText, SearchHighlightProvider } from './SearchHighlight'

const labels: Record<ProductionMediaKind, string> = { all: '全部影像', product: '产品影像', mold: '版种影像' }

function MediaTaskCard({ task, returnTo, scope }: { task: ProductionMediaTask; returnTo: string; scope: string }) {
  const product = task.kind === 'mold' ? '版种' : task.orderType === '大货' ? '大货' : task.orderType === '样品' ? '样品' : '产品'
  const skipMedia = task.kind === 'product' && task.needsProductImages === false
  const actionText = skipMedia ? '直接入库（免影像）' : `提交${product}影像`
  const badgeText = skipMedia ? '免影像入库' : `${product}影像`
  const [imageFailed, setImageFailed] = useState(false)
  return <li className="overflow-hidden rounded-panel border border-border bg-surface shadow-card">
    <Link to={withWorkspaceRecordScope('/production-orders/' + encodeURIComponent(task.businessId || task.id), scope)} state={{ returnTo }} aria-label={actionText + ' ' + (task.sku || task.businessId || task.id)} className="block p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus active:bg-brand-surface">
      <div className="flex min-w-0 items-start gap-3">
        <div className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-card bg-brand-surface text-brand">
          {task.image && !imageFailed ? <img src={task.image} alt="产品图" loading="lazy" decoding="async" onError={() => setImageFailed(true)} className="size-full object-contain" /> : <Gem size={28} aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap gap-1.5 text-xs"><span className="rounded bg-brand-surface px-2 py-0.5 font-medium text-brand">{badgeText}</span>{task.orderType && (task.kind === 'mold' || skipMedia) && <span className="rounded bg-surface-muted px-2 py-0.5 text-muted">{task.orderType}</span>}</div>
          <h2 className="break-all text-base font-semibold leading-6 text-ink">{task.sku ? <HighlightedText text={task.sku} field="sku" /> : '未填写 SKU'}</h2>
          <p className="mt-1 break-all font-mono text-xs text-muted"><HighlightedText text={task.businessId || task.id} field="recordId" /></p>
        </div>
      </div>
      <dl className="mt-3 space-y-1 text-xs leading-5 text-muted">
        {task.businessSku && task.businessSku !== task.sku && <div className="flex gap-2"><dt className="shrink-0">业务 SKU</dt><dd className="min-w-0 break-all text-text"><HighlightedText text={task.businessSku} field="businessSku" /></dd></div>}
        {task.mabangOrder && <div className="flex gap-2"><dt className="shrink-0">马帮单号</dt><dd className="min-w-0 break-all text-text"><HighlightedText text={task.mabangOrder} field="mabangOrder" /></dd></div>}
        {(task.followerRequirements || task.productionRequirements) && <div><dt className="sr-only">生产要求</dt><dd className="line-clamp-2 whitespace-pre-wrap break-words text-text"><HighlightedText text={task.followerRequirements || task.productionRequirements} field="productionRequirements" snippet /></dd></div>}
      </dl>
      <div className="mt-3 flex min-h-11 items-center justify-between rounded-control bg-brand-surface px-3 font-semibold text-brand"><span className="inline-flex items-center gap-2 text-sm">{skipMedia ? <CheckCircle2 size={18} aria-hidden="true" /> : <Camera size={18} aria-hidden="true" />}{actionText}</span><ChevronRight size={18} aria-hidden="true" /></div>
    </Link>
  </li>
}

export function ProductionMobileMediaTasks({ canViewTestRecords = false }: { canViewTestRecords?: boolean }) {
  const location = useLocation()
  const initial = new URLSearchParams(location.search)
  const scope = canViewTestRecords && initial.get('scope') === 'test' ? 'test' : ''
  const [query, setQuery] = useState(initial.get('mediaSearch') || '')
  const [kind, setKind] = useState<ProductionMediaKind>(() => PRODUCTION_MEDIA_KINDS.find((value) => value === initial.get('mediaKind')) || 'all')
  const [page, setPage] = useState(1)
  const [retry, setRetry] = useState(0)
  const [data, setData] = useState<(ProductionMediaTaskResponse & { searchKey: string; hasMore: boolean }) | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const search = new URLSearchParams({ mediaKind: kind })
  if (query) search.set('mediaSearch', query)
  const returnTo = withWorkspaceRecordScope('/production-orders?' + search, scope)
  const searchKey = scope + ':' + kind + ':' + query.trim()

  useEffect(() => {
    if (composing) return
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ kind, query: query.trim(), page: String(page), pageSize: '20' })
      void requestJson<ProductionMediaTaskResponse>(withWorkspaceRecordScope('/api/production-media-tasks?' + params, scope), { signal: controller.signal })
        .then((result) => {
          if (controller.signal.aborted) return
          setData((previous) => ({ ...result, searchKey, hasMore: result.records.length === result.pageSize && result.page * result.pageSize < result.total, records: page === 1 || previous?.searchKey !== searchKey ? result.records : [...previous.records, ...result.records.filter((task) => !previous.records.some((item) => item.id === task.id))] }))
        })
        .catch((cause) => { if (!controller.signal.aborted) setError(readableApiError(cause, '影像任务加载失败，请重试。')) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, query ? 250 : 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [scope, kind, query, page, retry, composing, searchKey])

  const changeSearch = (value: string) => { setQuery(value); setPage(1) }
  const finishComposition = () => {
    const value = input.current?.value
    if (value !== undefined && value !== query) changeSearch(value)
    setComposing(false)
  }
  const currentData = data?.searchKey === searchKey ? data : null
  const tasks = currentData?.records || []
  return <section aria-label="移动端影像待办" className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col overflow-y-auto overscroll-contain pb-[max(16px,env(safe-area-inset-bottom))]">
    <div className="sticky top-0 z-10 bg-canvas pb-3">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div><h1 className="text-xl font-semibold text-ink">待提交影像{scope === 'test' ? '（测试）' : ''}</h1><p className="mt-1 text-xs text-muted">只显示当前身份可提交的任务</p></div>
        <UiButton aria-label="刷新影像任务" icon={RefreshCw} disabled={loading} className="min-h-11" onClick={() => { setPage(1); setRetry((value) => value + 1) }}>刷新</UiButton>
      </div>
      <p role="note" className="mb-3 rounded-control border border-border bg-surface px-3 py-2 text-xs leading-5 text-muted">这里是现场采集用的影像待办，仅列出待提交产品或版种影像的任务，不包含全部生产单。查进度、确认产品及其他办理请使用桌面生产工作台。</p>
      <form role="search" onSubmit={(event) => { event.preventDefault(); finishComposition(); input.current?.blur() }} className="relative">
        <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 text-muted" />
        <input ref={input} type="search" aria-label="搜索影像任务" placeholder="搜索 SKU、生产编号、马帮单号…" value={query} onChange={(event) => changeSearch(event.target.value)} onCompositionStart={() => setComposing(true)} onCompositionEnd={finishComposition} onBlur={finishComposition} className="h-12 w-full min-w-0 rounded-control border border-border-strong bg-surface pl-10 pr-12 text-base text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15" />
        {query && <button type="button" aria-label="清空搜索" className="absolute right-0 top-0 grid size-12 place-items-center text-muted" onClick={() => { changeSearch(''); input.current?.focus() }}><X size={18} /></button>}
      </form>
      <div aria-label="影像类型" className="mt-3 grid grid-cols-3 gap-1 rounded-control bg-surface-muted p-1">{PRODUCTION_MEDIA_KINDS.map((value) => <button key={value} type="button" aria-pressed={value === kind} onClick={() => { if (value === kind) return; setKind(value); setPage(1) }} className={'min-h-11 rounded-control px-1 text-sm font-medium ' + (value === kind ? 'bg-surface text-brand shadow-sm' : 'text-muted')}>{labels[value]}</button>)}</div>
    </div>
    {error && <div role="alert" className="mb-3 rounded-control border border-danger-border bg-danger-surface p-3 text-sm text-danger"><p>{error}</p><UiButton className="mt-2 min-h-11" onClick={() => setRetry((value) => value + 1)}>重试</UiButton></div>}
    <p role="status" aria-live="polite" className="mb-3 text-xs text-muted">{loading ? <LoadingStatus>正在加载影像任务…</LoadingStatus> : '共 ' + (currentData?.total || 0) + ' 条待提交影像'}</p>
    <SearchHighlightProvider query={query} scope="all" module="production">
      <ul aria-label="影像任务列表" aria-busy={loading} className="space-y-3">{tasks.map((task) => <MediaTaskCard key={task.id} task={task} returnTo={returnTo} scope={scope} />)}</ul>
    </SearchHighlightProvider>
    {!loading && !error && !tasks.length && <div className="rounded-panel border border-dashed border-border bg-surface px-5 py-12 text-center"><Camera size={32} aria-hidden="true" className="mx-auto mb-3 text-subtle" /><p className="font-medium text-text">{query.trim() ? '没有匹配的影像任务' : '目前没有待提交影像'}</p><p className="mt-2 text-sm text-muted">{query.trim() ? '试试其他 SKU、编号或生产要求。' : '产品或版种进入影像环节后会显示在这里。'}</p></div>}
    {!!tasks.length && currentData?.hasMore && <UiButton className="mt-4 min-h-12 w-full shrink-0" disabled={loading || !!error} onClick={() => setPage((value) => value + 1)}>加载更多</UiButton>}
  </section>
}
