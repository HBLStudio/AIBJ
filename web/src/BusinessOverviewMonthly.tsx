import { useEffect, useMemo, useRef, useState, type UIEvent } from 'react'
import { Search } from 'lucide-react'
import {
  defaultSkuDateRange,
  pagedSkuDays,
  personHasSkuInPeriods,
  skuDaysInRange,
  skuPeriodLabel,
  type MonthlySkuPerson,
  type OverviewMonthlySku,
  type SkuDateRange,
} from './businessOverviewModel'
import { PersonBadge } from './PersonBadge'
import { SkuBoardControls } from './BusinessOverviewSkuControls'

const FILTER_AFTER = 8
const SKU_NAME_COL = '11rem'
const SKU_DAY_COL = '8.25rem'

type MetricKey = 'submitted' | 'approved' | 'ordered' | 'produced'
type MetricColumn = { key: MetricKey; label: string; hint: string }

const QUOTER_METRICS: MetricColumn[] = [
  { key: 'submitted', label: '业务提交', hint: '业务员提交给报价员审核' },
  { key: 'approved', label: '报价通过', hint: '完成报价' },
]
const SALES_METRICS: MetricColumn[] = [
  { key: 'submitted', label: '业务提交', hint: '业务员提交给报价员审核' },
  { key: 'ordered', label: '业务下单', hint: '有确认工费记录' },
  { key: 'produced', label: '确认生产', hint: '老板审核通过' },
]

function MetricCell({ value }: { value: number }) {
  return <td className={`px-1.5 py-1.5 text-right text-sm tabular-nums ${value === 0 ? 'text-[#c5d0d3]' : 'font-semibold text-[#263c43]'}`}>{value}</td>
}

function MetricHeading({ label }: { label: string }) {
  return <span className="inline-flex flex-col items-end leading-tight">
    <span>{label.slice(0, 2)}</span>
    {label.length > 2 ? <span>{label.slice(2)}</span> : null}
  </span>
}

function filterPeople(people: MonthlySkuPerson[], query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return people
  return people.filter((person) => person.name.toLowerCase().includes(needle))
}

function metricValue(person: MonthlySkuPerson, key: MetricKey, index: number) {
  return person[key][index] ?? 0
}

function useSkuPaging(data: OverviewMonthlySku) {
  const today = /^\d{4}-\d{2}-\d{2}$/.test(data.toDate) ? data.toDate : ''
  const min = /^\d{4}-\d{2}-\d{2}$/.test(data.fromDate) ? data.fromDate : today
  const [range, setRange] = useState<SkuDateRange>(() => defaultSkuDateRange(data.fromDate, data.toDate))
  const [page, setPage] = useState(1)
  useEffect(() => { setPage(1) }, [range.start, range.end])
  const indexOf = useMemo(() => new Map(data.periods.map((period, index) => [period, index])), [data.periods])
  const rangedDays = useMemo(() => skuDaysInRange(data.periods, range.start, range.end), [data.periods, range.end, range.start])
  const rangedIndexes = useMemo(() => rangedDays.map((period) => indexOf.get(period) ?? -1).filter((index) => index >= 0), [indexOf, rangedDays])
  const paged = pagedSkuDays(rangedDays, page)
  const visiblePeriods = paged.days.map((period) => ({ period, index: indexOf.get(period) ?? 0 }))
  return { today, min, range, setRange, setPage, paged, visiblePeriods, rangedIndexes }
}

type SkuPaging = ReturnType<typeof useSkuPaging>

function useSyncedScroll() {
  const nodes = useRef<HTMLElement[]>([])
  const bind = (node: HTMLElement | null) => {
    nodes.current = nodes.current.filter((item) => item.isConnected && item !== node)
    if (node) nodes.current.push(node)
  }
  const onScroll = (event: UIEvent<HTMLElement>) => {
    const left = event.currentTarget.scrollLeft
    for (const node of nodes.current) {
      if (node !== event.currentTarget && node.scrollLeft !== left) node.scrollLeft = left
    }
  }
  return { bind, onScroll }
}

function MonthlySkuTable({
  metrics,
  periods,
  today,
  people,
}: {
  metrics: MetricColumn[]
  periods: Array<{ period: string; index: number }>
  today: string
  people: MonthlySkuPerson[]
}) {
  const periodTone = (period: string) => (period === today ? 'bg-[#f4faf8]' : 'bg-white')
  const metricWidth = `calc(${SKU_DAY_COL} / ${Math.max(1, metrics.length)})`
  return <table className="w-full table-fixed border-separate border-spacing-0 text-left" style={{ minWidth: `calc(${SKU_NAME_COL} + ${periods.length} * ${SKU_DAY_COL})` }}>
    <colgroup>
      <col style={{ width: SKU_NAME_COL }} />
      {periods.flatMap(({ period }) => metrics.map((metric) => (
        <col key={`${period}:${metric.key}`} style={{ width: metricWidth }} />
      )))}
    </colgroup>
    <thead>
      <tr>
        <th scope="col" className="sticky left-0 z-20 border-b border-[#edf1f2] bg-white px-2 py-2 text-xs font-medium text-[#607078]" />
        {periods.map(({ period }) => (
          <th key={period} scope="col" colSpan={metrics.length} role="columnheader" data-sku-day={period} className={`border-b border-[#edf1f2] px-2 py-2 text-center text-xs font-semibold tabular-nums text-[#40525b] ${periodTone(period)}`}>
            {skuPeriodLabel(period, '', today)}
          </th>
        ))}
      </tr>
      <tr>
        <th scope="col" className="sticky left-0 z-20 border-b border-[#edf1f2] bg-white px-2 py-1.5 text-xs font-medium text-[#607078]" />
        {periods.map(({ period }) => metrics.map((metric) => (
          <th key={`${period}:${metric.key}`} scope="col" aria-label={metric.label} title={metric.hint} className={`border-b border-[#edf1f2] px-1.5 py-1.5 text-right text-[11px] font-medium text-[#607078] ${periodTone(period)}`}><MetricHeading label={metric.label} /></th>
        )))}
      </tr>
    </thead>
    <tbody>
      {people.map((person, row) => <tr key={`${person.unionId ?? ''}:${person.name}:${row}`} className="hover:bg-[#f7fafa]">
        <th scope="row" className="sticky left-0 z-10 overflow-hidden bg-white px-2 py-1.5 text-sm font-medium">
          <PersonBadge person={{ unionId: person.unionId, name: person.name, avatarUrl: person.avatarUrl }} size="xs" />
        </th>
        {periods.map(({ period, index }) => metrics.map((metric) => (
          <MetricCell key={`${row}:${period}:${metric.key}`} value={metricValue(person, metric.key, index)} />
        )))}
      </tr>)}
    </tbody>
  </table>
}

function MonthlySkuCard({
  title,
  metrics,
  people,
  paging,
  onScroll,
  scrollRef,
}: {
  title: string
  metrics: MetricColumn[]
  people: MonthlySkuPerson[]
  paging: SkuPaging
  onScroll: (event: UIEvent<HTMLElement>) => void
  scrollRef: (node: HTMLElement | null) => void
}) {
  const { today, min, range, setRange, setPage, paged, visiblePeriods, rangedIndexes } = paging
  const visiblePeople = useMemo(() => people.filter((person) => personHasSkuInPeriods(person, rangedIndexes)), [people, rangedIndexes])
  const [query, setQuery] = useState('')
  const filteredPeople = useMemo(() => filterPeople(visiblePeople, query), [query, visiblePeople])
  const showSearch = visiblePeople.length > FILTER_AFTER
  return <section aria-label={title} className="min-w-0 overflow-hidden rounded-lg border border-[#dce5e6] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <h2 className="text-sm font-semibold text-[#263c43]">{title}</h2>
      {visiblePeople.length > 0 ? <span className="text-xs tabular-nums text-[#607078]">{visiblePeople.length}</span> : null}
      {showSearch ? <label className="flex h-8 min-w-[12rem] max-w-[20rem] flex-1 items-center gap-2 rounded-md border border-[#dce5e6] bg-[#fbfcfc] px-2.5 focus-within:border-[#6fb9aa]">
        <Search size={14} className="shrink-0 text-[#607078]" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={`${title}筛选`}
          placeholder="筛选名称"
          className="min-w-0 flex-1 bg-transparent text-sm text-[#263c43] outline-none"
        />
      </label> : null}
      <div className="ml-auto">
        <SkuBoardControls
          range={range}
          min={min}
          max={today || range.end}
          today={today}
          page={paged.page}
          pageCount={paged.pageCount}
          pageDays={paged.days}
          onRangeChange={setRange}
          onPageChange={setPage}
        />
      </div>
    </div>
    {filteredPeople.length === 0 && query.trim() ? <p className="py-8 text-sm text-[#607078]">没有匹配</p> : <div ref={scrollRef} onScroll={onScroll} className="min-w-0 isolate overflow-x-auto overscroll-x-contain" data-sku-h-scroll>
      <MonthlySkuTable metrics={metrics} periods={visiblePeriods} today={today} people={filteredPeople} />
    </div>}
  </section>
}

export function MonthlySkuBoard({ data }: { data: OverviewMonthlySku }) {
  const paging = useSkuPaging(data)
  const scroll = useSyncedScroll()
  if (data.periods.length === 0) return null
  return <div className="space-y-3">
    <MonthlySkuCard title="报价员" metrics={QUOTER_METRICS} people={data.quoters} paging={paging} onScroll={scroll.onScroll} scrollRef={scroll.bind} />
    <MonthlySkuCard title="业务员" metrics={SALES_METRICS} people={data.salespeople} paging={paging} onScroll={scroll.onScroll} scrollRef={scroll.bind} />
  </div>
}
