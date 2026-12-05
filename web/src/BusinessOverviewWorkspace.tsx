import { LoadingStatus } from './LoadingStatus'
import { useEffect, useState } from 'react'
import { RefreshCw, RotateCcw } from 'lucide-react'
import { requestJson } from './apiClient'
import { BusinessOverviewKpis } from './BusinessOverviewKpis'
import { MaterialMix } from './BusinessOverviewMix'
import { MonthlySkuBoard } from './BusinessOverviewMonthly'
import { PersonColumn } from './BusinessOverviewPeople'
import { RANK_COLORS, completeOverview, type OverviewPayload, type OverviewRange } from './businessOverviewModel'
import { readableApiError } from './errorMessages'
import { formatDateTime } from './OperationsFormat'

const RANGES: Array<{ id: OverviewRange; label: string }> = [
  { id: 'today', label: '今天' },
  { id: '7d', label: '近 7 天' },
  { id: '30d', label: '近 30 天' },
  { id: 'all', label: '全部' },
]

export function BusinessOverviewWorkspace() {
  const [range, setRange] = useState<OverviewRange>('7d')
  const [data, setData] = useState<OverviewPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    requestJson<OverviewPayload>(`/api/overview?range=${range}`, { signal: controller.signal })
      .then((next) => {
        if (controller.signal.aborted) return
        setData(completeOverview(next))
        setError(null)
        setLoading(false)
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setError(readableApiError(reason, '经营概览暂时不可用，请稍后重试。'))
        setLoading(false)
      })
    return () => controller.abort()
  }, [range, reloadKey])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setReloadKey((value) => value + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const current = data?.range === range ? data : null

  return <section className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="统计范围">
        {RANGES.map((item) => <button key={item.id} type="button" role="tab" aria-selected={range === item.id} onClick={() => setRange(item.id)} className={`h-9 rounded-md px-3 text-sm font-semibold ${range === item.id ? 'bg-[#087f68] text-white' : 'border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68]'}`}>{item.label}</button>)}
      </div>
      <div className="flex items-center gap-2">
        {current ? <p className="text-xs text-[#607078]">更新于 {formatDateTime(current.generatedAt)}</p> : null}
        <button type="button" onClick={() => setReloadKey((value) => value + 1)} disabled={loading} title="刷新经营概览" aria-label="刷新经营概览" className="grid size-9 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
      </div>
    </div>
    <p data-frontend-metrics-scope role="note" className="text-xs leading-5 text-muted">统计范围：仅展示当前账号可访问的服务端业务汇总；当前版本不启用前端行为埋点，不采集客户内容、字段值、Cookie 或完整 URL。</p>
    {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span>{error}</span><button type="button" onClick={() => setReloadKey((value) => value + 1)} title="重试加载" aria-label="重试加载" className="grid size-8 shrink-0 place-items-center rounded-md border border-[#e6aa9c] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button></div>}
    {loading && !current ? <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-12 text-center text-sm text-[#607078]"><LoadingStatus>正在加载经营概览...</LoadingStatus></div> : current && <>
      <BusinessOverviewKpis summary={current.summary} previous={current.previous} daily={current.daily} toDate={current.toDate} range={current.range} grain={current.dailyGrain} />
      <MaterialMix key={`${current.range}:${current.generatedAt}:mix`} mix={current.mix} mixDaily={current.mixDaily} days={current.days} toDate={current.toDate} grain={current.dailyGrain} />
      <div className="grid gap-3 lg:grid-cols-3">
        <PersonColumn title="业务员新建" people={current.salespeople} color={RANK_COLORS.sales} />
        <PersonColumn title="业务员下单" people={current.orderSalespeople} color={RANK_COLORS.orders} />
        <PersonColumn title="报价员处理" people={current.quoters} color={RANK_COLORS.quoters} />
      </div>
      <MonthlySkuBoard data={current.monthlySku} />
    </>}
  </section>
}
