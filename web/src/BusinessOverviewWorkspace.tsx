import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChartNoAxesCombined, ClipboardList, LayoutGrid, RefreshCw, RotateCcw, UsersRound } from 'lucide-react'
import { productionKpiMonth, type ProductionKpi } from '../../shared/production-kpi'
import { requestJson } from './apiClient'
import { BusinessOverviewKpis } from './BusinessOverviewKpis'
import { MaterialMix } from './BusinessOverviewMix'
import { MonthlySkuBoard } from './BusinessOverviewMonthly'
import { PersonColumn } from './BusinessOverviewPeople'
import { ProductionKpiDetails, ProductionKpiMonthPicker, ProductionKpiSummary } from './BusinessOverviewProductionKpi'
import { RANK_COLORS, completeOverview, type OverviewPayload, type OverviewRange } from './businessOverviewModel'
import { readableApiError } from './errorMessages'
import { LoadingStatus } from './LoadingStatus'
import { formatDateTime } from './OperationsFormat'

const RANGES: Array<{ id: OverviewRange; label: string }> = [
  { id: 'today', label: '今天' },
  { id: '7d', label: '近 7 天' },
  { id: '30d', label: '近 30 天' },
  { id: 'all', label: '全部' },
]

const VIEWS = [
  { id: 'summary', label: '总览', Icon: LayoutGrid },
  { id: 'production', label: '生产 KPI', Icon: ClipboardList },
  { id: 'quotes', label: '报价分析', Icon: ChartNoAxesCombined },
  { id: 'people', label: '人员明细', Icon: UsersRound },
] as const

type OverviewView = typeof VIEWS[number]['id']

type ReportState<T> = { url: string; data?: T; loading: boolean; error?: string }
const overviewError = '经营概览暂时不可用，请稍后重试。'

function useReport<T>(url: string, reloadKey: number, fallback: string) {
  const [state, setState] = useState<ReportState<T>>({ url, loading: true })
  useEffect(() => {
    const controller = new AbortController()
    setState((last) => ({ url, loading: true, data: last.url === url ? last.data : undefined }))
    requestJson<T>(url, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setState({ url, data, loading: false })
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setState((last) => ({ ...last, loading: false, error: readableApiError(reason, fallback) }))
    })
    return () => controller.abort()
  }, [url, reloadKey, fallback])
  return state.url === url ? state : { url, loading: true }
}

function OverviewTabs({ view, onChange }: { view: OverviewView; onChange: (view: OverviewView) => void }) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = VIEWS.length - 1
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = index === 0 ? last : index - 1; break
      case 'ArrowRight': next = index === last ? 0 : index + 1; break
      case 'Home': next = 0; break
      case 'End': next = last; break
      default: return
    }
    event.preventDefault()
    onChange(VIEWS[next]!.id)
    buttons.current[next]?.focus()
  }
  return <div role="tablist" aria-label="经营概览视图" className="-mx-1 grid grid-cols-2 gap-1 border-t border-border-subtle pt-2 sm:mx-0 sm:flex sm:flex-wrap sm:gap-2">
    {VIEWS.map(({ id, label, Icon }, index) => <button key={id} id={'overview-tab-' + id} type="button" role="tab" ref={(node) => { buttons.current[index] = node }}
      tabIndex={view === id ? 0 : -1} aria-controls={'overview-panel-' + id} aria-selected={view === id} onKeyDown={(event) => onKeyDown(event, index)} onClick={() => onChange(id)}
      className={'flex min-h-10 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium sm:px-4 ' + (view === id ? 'bg-brand-surface text-brand-ink' : 'text-muted hover:bg-surface-muted hover:text-ink')}>
      <Icon size={16} aria-hidden="true" />{label}
    </button>)}
  </div>
}

function OverviewRangePicker({ range, onChange }: { range: OverviewRange; onChange: (range: OverviewRange) => void }) {
  return <div className="flex max-w-full flex-wrap gap-0.5 rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="统计范围">
    {RANGES.map((item) => <button key={item.id} type="button" aria-pressed={range === item.id} onClick={() => onChange(item.id)} className={'min-h-8 rounded-md px-2.5 text-sm font-medium ' + (range === item.id ? 'bg-brand-surface text-brand-ink' : 'text-muted hover:bg-surface-muted hover:text-ink')}>{item.label}</button>)}
  </div>
}

function ReportStatus({ loading, error, onRetry, children }: { loading: boolean; error?: string; onRetry: () => void; children: ReactNode }) {
  if (loading) return <div className="rounded-lg border border-border bg-surface px-4 py-4 text-sm"><LoadingStatus>{children}</LoadingStatus></div>
  if (!error) return null
  return <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger">
    <span>{error}</span><button type="button" onClick={onRetry} title="重试加载" aria-label="重试加载" className="grid size-8 shrink-0 place-items-center rounded-md border border-danger-border bg-surface hover:bg-danger-surface"><RotateCcw size={14} /></button>
  </div>
}

export function BusinessOverviewWorkspace() {
  const [view, setView] = useState<OverviewView>('summary')
  const [range, setRange] = useState<OverviewRange>('7d')
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const currentMonth = productionKpiMonth()
  const month = view === 'production' ? selectedMonth ?? currentMonth : currentMonth
  const reload = () => setReloadKey((value) => value + 1)
  const overview = useReport<OverviewPayload>('/api/overview?range=' + range, reloadKey, overviewError)
  const production = useReport<ProductionKpi>('/api/overview/production-kpi?month=' + month, reloadKey, '生产 KPI 暂时不可用，请稍后重试。')
  const current = overview.data ? completeOverview(overview.data) : null

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setReloadKey((value) => value + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const activeReport = view === 'production' ? production : overview
  const productionStatus = <ReportStatus loading={production.loading && !production.data} error={production.error} onRetry={reload}>正在加载生产 KPI…</ReportStatus>
  const rangePicker = <OverviewRangePicker range={range} onChange={setRange} />

  return <section className="mx-auto min-w-0 max-w-[100rem] space-y-4 sm:space-y-5">
    <header className="space-y-3 rounded-card border border-border bg-surface px-4 pt-4 pb-2 shadow-card sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[1.4rem] leading-tight font-semibold tracking-tight text-ink-strong sm:text-[1.65rem]">经营概览</h1>
        <div className="flex min-w-0 items-center gap-2.5">
          {activeReport.data && <p className="text-xs tabular-nums text-muted">更新于 {formatDateTime(activeReport.data.generatedAt)}</p>}
          <button type="button" onClick={reload} disabled={activeReport.loading} title="刷新经营概览" aria-label="刷新经营概览" className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-surface text-muted hover:border-focus hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"><RefreshCw size={16} className={activeReport.loading ? 'animate-spin motion-reduce:animate-none' : ''} /></button>
        </div>
      </div>
      <OverviewTabs view={view} onChange={setView} />
    </header>

    <div id={'overview-panel-' + view} role="tabpanel" aria-labelledby={'overview-tab-' + view} className="min-w-0 space-y-4 sm:space-y-5">
      {view === 'summary' && <>
        <ProductionKpiSummary month={month} counts={production.data?.totals} onOpen={() => {
          setView('production')
          requestAnimationFrame(() => document.getElementById('overview-tab-production')?.focus())
        }} />
        {productionStatus}
      </>}

      {view === 'production' ? <>
        <ProductionKpiMonthPicker month={month} currentMonth={currentMonth} onChange={(next) => setSelectedMonth(next === currentMonth ? null : next)} />
        <ProductionKpiSummary month={month} counts={production.data?.totals} />
        {productionStatus}
        {production.data && <ProductionKpiDetails report={production.data} />}
      </> : <>
        {view !== 'people' && <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">{view === 'summary' ? '报价与工费' : '报价趋势与人员排名'}</h2>
          {rangePicker}
        </div>}
        <ReportStatus loading={overview.loading && !current} error={overview.error} onRetry={reload}>正在加载经营概览...</ReportStatus>
        {current && (view === 'people' ? <MonthlySkuBoard data={current.monthlySku} /> : <>
          <BusinessOverviewKpis summary={current.summary} previous={current.previous} daily={current.daily} toDate={current.toDate} range={current.range} grain={current.dailyGrain} showLabor={view === 'summary'} />
          {view === 'quotes' && <>
            <MaterialMix key={current.range} mix={current.mix} mixDaily={current.mixDaily} days={current.days} toDate={current.toDate} grain={current.dailyGrain} />
            <div className="grid gap-3 lg:grid-cols-3">
              <PersonColumn title="业务员新建" people={current.salespeople} color={RANK_COLORS.sales} />
              <PersonColumn title="业务员下单" people={current.orderSalespeople} color={RANK_COLORS.orders} />
              <PersonColumn title="报价员处理" people={current.quoters} color={RANK_COLORS.quoters} />
            </div>
          </>}
        </>)}
      </>}
    </div>
  </section>
}
