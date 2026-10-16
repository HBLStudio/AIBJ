import { useMemo, useState } from 'react'
import { MixPie } from './BusinessOverviewMixPie'
import { MixTrend } from './BusinessOverviewMixTrend'
import { MIX_OTHER_NAME, mixRanking, mixShares, mixTrendPoints, mixTrendSeries, type MixTabId } from './overviewMixChart'
import { RANK_COLORS, RANK_LIMIT, type OverviewDailyGrain, type OverviewMixDailyRow, type OverviewMixRow } from './businessOverviewModel'
import { RankDialog } from './BusinessOverviewRank'

const MIX_TABS: Array<{ id: MixTabId; title: string }> = [
  { id: 'material', title: '材质' },
  { id: 'style', title: '款式' },
  { id: 'combo', title: '材质款式' },
]

export function MaterialMix({
  mix,
  mixDaily,
  days,
  toDate,
  grain = 'day',
}: {
  mix: OverviewMixRow[]
  mixDaily: OverviewMixDailyRow[]
  days: string[]
  toDate: string
  grain?: OverviewDailyGrain
}) {
  const [tabId, setTabId] = useState<MixTabId>('material')
  const [open, setOpen] = useState(false)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const toggleFocus = (key: string) => setFocusKey((current) => current === key ? null : key)
  const current = useMemo(() => {
    const items = mixRanking(mix, tabId)
    const title = MIX_TABS.find((tab) => tab.id === tabId)?.title ?? '材质'
    const series = mixTrendSeries(items)
    return {
      title,
      items,
      series,
      slices: mixShares(items),
      points: mixTrendPoints(days, mixDaily, tabId, series),
    }
  }, [days, mix, mixDaily, tabId])
  const barColor = RANK_COLORS[tabId]
  const showTrend = current.series.length > 0 && mixDaily.length > 0 && days.length > 0
  const pickKey = (key: string) => {
    if (key === MIX_OTHER_NAME) {
      setOpen(true)
      return
    }
    toggleFocus(key)
  }

  return <section aria-label="报价结构" className="relative isolate rounded-lg border border-[#dce5e6] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="text-sm font-semibold text-[#263c43]">报价结构</h2>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1" role="tablist" aria-label="报价结构切面">
        {MIX_TABS.map((tab) => <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tabId === tab.id}
          onClick={() => { setTabId(tab.id); setOpen(false); setFocusKey(null) }}
          className={`h-7 rounded-md px-2 text-xs font-semibold ${tabId === tab.id ? 'bg-[#eef8f5] text-[#087f68]' : 'text-[#607078] hover:bg-[#f5f8f8] hover:text-[#40525b]'}`}
        >{tab.title}</button>)}
      </div>
      {current.items.length > RANK_LIMIT ? <span className="text-xs tabular-nums text-[#607078]">{current.items.length}</span> : null}
    </div>
    {current.items.length === 0 ? null : <>
      <div className="mt-3"><MixPie key={tabId} title={current.title} slices={current.slices} focusKey={focusKey} onToggleFocus={pickKey} /></div>
      {showTrend ? <div className="mt-4 min-w-0"><MixTrend key={tabId} title={current.title} points={current.points} series={current.series} toDate={toDate} grain={grain} focusKey={focusKey} onToggleFocus={pickKey} /></div> : null}
    </>}
    {open ? <RankDialog title={current.title} items={current.items} color={barColor} onClose={() => setOpen(false)} /> : null}
  </section>
}
