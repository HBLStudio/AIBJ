import type { ReactNode } from 'react'
import { DailyTrend, LABOR_TREND_SERIES, QUOTE_TREND_SERIES } from './BusinessOverviewTrend'
import {
  formatHours,
  hoursDelta,
  periodDelta,
  periodDeltaBaseline,
  periodDeltaTone,
  showPeriodDelta,
  type OverviewDailyGrain,
  type OverviewDay,
  type OverviewDeltaKind,
  type OverviewRange,
  type OverviewSummary,
} from './businessOverviewModel'

function KpiCell({
  label,
  value,
  unit,
  kind,
  current,
  previous,
  range,
  hours,
}: {
  label: string
  value: string
  unit?: string
  kind: OverviewDeltaKind
  current: number | null
  previous: number | null
  range: OverviewRange
  hours?: boolean
}) {
  const showDelta = showPeriodDelta(range)
  const left = current ?? 0
  const right = previous ?? 0
  const delta = !showDelta ? '' : hours ? hoursDelta(current, previous) : periodDelta(left, right)
  const baseline = showDelta ? periodDeltaBaseline(range) : ''
  return <div role="group" aria-label={label}>
    <p className="text-xs text-muted">{label}</p>
    <p className="mt-1.5 text-[1.65rem] font-semibold leading-none tabular-nums text-ink">
      {value}
      {unit ? <span className="ml-1 text-sm font-medium text-muted">{unit}</span> : null}
    </p>
    {delta && baseline ? <p className="mt-1 text-[11px] text-muted">
      {baseline}{' '}
      <span className="tabular-nums" style={{ color: periodDeltaTone(kind, left, right) }}>{delta}</span>
    </p> : null}
  </div>
}

function DomainCard({
  title,
  accent,
  range,
  cells,
  children,
}: {
  title: string
  accent: string
  range: OverviewRange
  cells: Array<{
    label: string
    value: string
    unit?: string
    kind: OverviewDeltaKind
    current: number | null
    previous: number | null
    hours?: boolean
  }>
  children: ReactNode
}) {
  return <section aria-label={title} className="min-w-0 rounded-card border border-border bg-surface p-4 shadow-card sm:p-5">
    <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><span aria-hidden="true" className="h-4 w-1 rounded-full" style={{ backgroundColor: accent }} />{title}</h2>
    <div className={`mt-3 grid gap-x-3 gap-y-4 rounded-lg bg-surface-muted p-3 ${cells.length >= 5 ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-4'}`}>
      {cells.map((cell) => <KpiCell key={cell.label} {...cell} range={range} />)}
    </div>
    <div className="mt-3">{children}</div>
  </section>
}

export function BusinessOverviewKpis({
  summary,
  previous,
  daily,
  toDate,
  range,
  grain = 'day',
  showLabor = true,
}: {
  summary: OverviewSummary
  previous: OverviewSummary
  daily: OverviewDay[]
  toDate: string
  range: OverviewRange
  grain?: OverviewDailyGrain
  showLabor?: boolean
}) {
  return <div className={showLabor ? 'grid gap-3 xl:grid-cols-2' : 'grid gap-3'}>
    <DomainCard
      title="珠宝报价"
      accent="#0d9f75"
      range={range}
      cells={[
        { label: '新增', value: String(summary.quotesCreated), kind: 'created', current: summary.quotesCreated, previous: previous.quotesCreated },
        { label: '通过', value: String(summary.quotesApproved), kind: 'approved', current: summary.quotesApproved, previous: previous.quotesApproved },
        {
          label: '平均用时',
          value: formatHours(summary.avgApproveHours),
          unit: summary.avgApproveHours === null ? undefined : '小时',
          kind: 'hours',
          current: summary.avgApproveHours,
          previous: previous.avgApproveHours,
          hours: true,
        },
        { label: '新客户', value: String(summary.newCustomers), kind: 'created', current: summary.newCustomers, previous: previous.newCustomers },
        { label: '退回', value: String(summary.quotesReturned), kind: 'returned', current: summary.quotesReturned, previous: previous.quotesReturned },
      ]}
    >
      <DailyTrend key={`${grain}:${daily[0]?.date}:${daily.at(-1)?.date}`} title="珠宝报价每天数量" points={daily} toDate={toDate} series={QUOTE_TREND_SERIES} grain={grain} />
    </DomainCard>
    {showLabor && <DomainCard
      title="工费审核"
      accent="#2563eb"
      range={range}
      cells={[
        { label: '新增', value: String(summary.laborCreated), kind: 'created', current: summary.laborCreated, previous: previous.laborCreated },
        { label: '通过', value: String(summary.laborApproved), kind: 'approved', current: summary.laborApproved, previous: previous.laborApproved },
        {
          label: '平均用时',
          value: formatHours(summary.laborAvgApproveHours),
          unit: summary.laborAvgApproveHours === null ? undefined : '小时',
          kind: 'hours',
          current: summary.laborAvgApproveHours,
          previous: previous.laborAvgApproveHours,
          hours: true,
        },
        { label: '下单', value: String(summary.productionOrders), kind: 'created', current: summary.productionOrders, previous: previous.productionOrders },
      ]}
    >
      <DailyTrend key={`${grain}:${daily[0]?.date}:${daily.at(-1)?.date}:labor`} title="工费审核每天数量" points={daily} toDate={toDate} series={LABOR_TREND_SERIES} grain={grain} />
    </DomainCard>}
  </div>
}
