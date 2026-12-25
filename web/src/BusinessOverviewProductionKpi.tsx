import { useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import {
  isProductionKpiMonth, productionKpiSkuTotal, shiftProductionKpiMonth,
  type ProductionKpi, type ProductionKpiCounts, type ProductionKpiGroup,
} from '../../shared/production-kpi'

const metrics = [
  { key: 'cad', label: 'CAD图数量' },
  { key: 'bulk', label: '大货 SKU' },
  { key: 'sample', label: '样品 SKU' },
  { key: 'total', label: 'SKU 合计' },
] as const
const numberFormat = new Intl.NumberFormat('zh-CN')

function monthLabel(month: string) {
  const [year, value] = month.split('-')
  return year + '年' + Number(value) + '月'
}

function countValue(counts: ProductionKpiCounts, key: typeof metrics[number]['key']) {
  return numberFormat.format(key === 'total' ? productionKpiSkuTotal(counts) : counts[key])
}

export function ProductionKpiSummary({ month, counts, onOpen }: {
  month: string
  counts?: ProductionKpiCounts
  onOpen?: () => void
}) {
  return <section aria-label="生产 KPI 汇总" className="overflow-hidden rounded-card bg-[#123a31] bg-linear-to-br from-[#112e28] to-[#1a5242] px-4 py-4 text-white sm:px-6 sm:py-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">生产 KPI</h2>
        <time dateTime={month} className="text-sm text-[#bed9ce]">{monthLabel(month)}</time>
      </div>
      {onOpen && <button type="button" className="inline-flex min-h-9 items-center gap-2 rounded-md border border-white/30 px-3 text-sm font-medium hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" onClick={onOpen}>
        查看 KPI 明细 <ArrowRight size={15} aria-hidden="true" />
      </button>}
    </div>
    <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      {metrics.map(({ key, label }) => <div key={key} className={key === 'total' ? 'rounded-lg bg-white/15 px-3 py-2.5 sm:px-4' : 'rounded-lg border border-white/15 px-3 py-2.5 sm:px-4'}>
        <dt className="text-xs font-medium text-[#d3e8df] sm:text-sm">{label}</dt>
        <dd className="mt-1 text-[1.7rem] leading-tight font-semibold tabular-nums sm:text-[2rem]">{counts ? countValue(counts, key) : '—'}</dd>
      </div>)}
    </dl>
  </section>
}

export function ProductionKpiMonthPicker({ month, currentMonth, onChange }: { month: string; currentMonth: string; onChange: (month: string) => void }) {
  const buttonClass = 'grid min-h-10 w-10 shrink-0 place-items-center rounded-md border border-border bg-surface text-ink hover:border-focus disabled:opacity-40'
  const updateMonth = (next: string) => {
    if (isProductionKpiMonth(next) && next <= currentMonth) onChange(next)
  }
  return <div className="inline-flex flex-wrap items-center gap-1.5">
    <button type="button" aria-label="上个月" disabled={month === '0001-01'} className={buttonClass} onClick={() => updateMonth(shiftProductionKpiMonth(month, -1))}><ChevronLeft size={17} aria-hidden="true" /></button>
    <input type="month" aria-label="KPI 统计月份" value={month} min="0001-01" max={currentMonth} onChange={(event) => updateMonth(event.target.value)} className="h-10 w-38 rounded-md border border-border bg-surface px-2.5 text-sm text-ink" />
    <button type="button" aria-label="下个月" disabled={month >= currentMonth} className={buttonClass} onClick={() => updateMonth(shiftProductionKpiMonth(month, 1))}><ChevronRight size={17} aria-hidden="true" /></button>
    {month !== currentMonth && <button type="button" className="min-h-10 rounded-md px-2.5 text-sm font-medium text-brand hover:bg-brand-surface" onClick={() => updateMonth(currentMonth)}>本月</button>}
  </div>
}

function kpiTotals(rows: ReadonlyArray<{ counts: ProductionKpiCounts }>) {
  return rows.reduce((total, { counts }) => ({ cad: total.cad + counts.cad, bulk: total.bulk + counts.bulk, sample: total.sample + counts.sample }), { cad: 0, bulk: 0, sample: 0 })
}

function filterGroups(groups: ProductionKpiGroup[], term: string) {
  if (!term) return groups
  return groups.flatMap((group) => {
    if (group.name.toLowerCase().includes(term)) return [group]
    const sales = group.sales.filter((person) => person.name.toLowerCase().includes(term))
    return sales.length ? [{ ...group, sales, counts: kpiTotals(sales) }] : []
  })
}

function CountCells({ counts }: { counts: ProductionKpiCounts }) {
  return <>{metrics.map(({ key }) => <td key={key} className="px-3 py-2.5 text-right tabular-nums">{countValue(counts, key)}</td>)}</>
}

export function ProductionKpiDetails({ report }: { report: ProductionKpi }) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const groups = filterGroups(report.groups, term)
  return <section aria-labelledby="production-kpi-details" className="min-w-0 overflow-hidden rounded-card border border-border bg-surface shadow-card">
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
      <h2 id="production-kpi-details" className="text-base font-semibold text-ink">人员明细</h2>
      {report.groups.length > 0 && <label className="flex h-9 min-w-0 max-w-full items-center gap-2 rounded-md border border-border bg-surface-muted px-2.5 focus-within:border-focus">
        <Search size={16} aria-hidden="true" className="shrink-0 text-muted" />
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="筛选跟单员或业务员" placeholder="筛选跟单员或业务员" className="w-43 min-w-0 bg-transparent text-sm outline-none" />
      </label>}
    </div>
    {groups.length === 0 ? <p className="border-t border-border-subtle px-5 py-9 text-sm text-muted">{term ? '没有匹配的人员。' : '本月暂无符合统计口径的记录。'}</p> :
      <div className="overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-focus" role="region" aria-label="生产 KPI 明细表" tabIndex={0}>
        <table className="w-full min-w-[35rem] border-collapse text-sm text-ink">
          <caption className="sr-only">{monthLabel(report.month)}生产 KPI</caption>
          <thead className="border-y border-border-subtle bg-surface-muted text-muted">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-left font-medium">跟单员</th>
              <th scope="col" className="px-3 py-2.5 text-left font-medium">业务员</th>
              {metrics.map(({ key, label }) => <th key={key} scope="col" className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{label}</th>)}
            </tr>
          </thead>
          {groups.map((group) => <tbody key={group.id ?? ''}>
            <tr className="border-t border-border-subtle bg-[#edf6f1] font-semibold text-brand-ink">
              <th scope="rowgroup" colSpan={2} className="px-4 py-2.5 text-left">{group.name} 小计</th>
              <CountCells counts={group.counts} />
            </tr>
            {group.sales.map((person) => <tr key={person.id ?? ''} className="border-t border-border-subtle hover:bg-surface-muted">
              <td />
              <th scope="row" className="px-3 py-2.5 text-left font-normal">{person.name}</th>
              <CountCells counts={person.counts} />
            </tr>)}
          </tbody>)}
          <tfoot className="border-t border-border bg-surface-muted font-semibold">
            <tr><th scope="row" colSpan={2} className="px-4 py-2.5 text-left">{term ? '筛选合计' : '全部合计'}</th><CountCells counts={term ? kpiTotals(groups) : report.totals} /></tr>
          </tfoot>
        </table>
      </div>}
    <details className="border-t border-border-subtle px-4 py-3 text-sm text-muted sm:px-5">
      <summary className="cursor-pointer font-medium text-ink">统计口径</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 leading-6">
        <li>CAD图数量按最终确认「可生产」的「业务确认CAD时间」归月。大货 SKU、样品 SKU 按最终的「跟单确认供应商时间」归月。</li>
        <li>用「生产数据」的「当前SKU」去重。同月同一 SKU 在每项指标中计一次，归到最近完成该环节的生产单。SKU 合计为大货 SKU 加样品 SKU。</li>
        <li>人员及大货、样品分类取生产单当前的「跟单员」「业务员」和「订单类型」。月份按北京时间计算。作废单、测试单和缺少有效办理记录或 SKU 的单据不计入。</li>
      </ul>
    </details>
  </section>
}
