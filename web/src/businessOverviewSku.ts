


export type MonthlySkuPerson = {
  unionId: string | null
  name: string
  avatarUrl: string | null
  submitted: number[]
  approved: number[]
  ordered: number[]
  produced: number[]
}


export type OverviewMonthlySku = {
  fromDate: string
  toDate: string
  periods: string[]
  quoters: MonthlySkuPerson[]
  salespeople: MonthlySkuPerson[]
}


export const numberOr = (value: number | null | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)


export function completeMonthlyPerson(input: Partial<MonthlySkuPerson> | null | undefined, periodCount: number): MonthlySkuPerson {
  const pad = (values?: number[]) => Array.from({ length: periodCount }, (_, index) => numberOr(values?.[index], 0))
  return {
    unionId: typeof input?.unionId === 'string' && input.unionId ? input.unionId : null,
    name: typeof input?.name === 'string' && input.name ? input.name : '未分配',
    avatarUrl: typeof input?.avatarUrl === 'string' && input.avatarUrl ? input.avatarUrl : null,
    submitted: pad(input?.submitted),
    approved: pad(input?.approved),
    ordered: pad(input?.ordered),
    produced: pad(input?.produced),
  }
}


export function completeMonthlySku(input?: Partial<OverviewMonthlySku> | null): OverviewMonthlySku {
  const periods = (input?.periods ?? []).filter((period) => /^\d{4}-\d{2}(-\d{2})?$/.test(period))
  return {
    fromDate: typeof input?.fromDate === 'string' ? input.fromDate : '',
    toDate: typeof input?.toDate === 'string' ? input.toDate : '',
    periods,
    quoters: (input?.quoters ?? []).map((person) => completeMonthlyPerson(person, periods.length)),
    salespeople: (input?.salespeople ?? []).map((person) => completeMonthlyPerson(person, periods.length)),
  }
}


export function monthlyLabel(month: string) {
  const match = /^(\d{4})-(\d{2})/.exec(month)
  if (!match) return month
  return `${Number(match[1])}/${Number(match[2])}`
}


export function isSkuDayPeriod(period: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(period)
}


export function isSkuMonthPeriod(period: string) {
  return /^\d{4}-\d{2}$/.test(period)
}


export function skuMonthOf(period: string) {
  return period.slice(0, 7)
}


export function skuPeriodLabel(period: string, currentMonth: string, today = '') {
  if (isSkuDayPeriod(period)) {
    if (period === today) return '今天'
    return `${Number(period.slice(5, 7))}/${Number(period.slice(8, 10))}`
  }
  if (period === currentMonth || period === `${currentMonth}-01`) return '本月'
  return monthlyLabel(period)
}


export const SKU_DAY_PAGE_SIZE = 7


export type SkuDateRange = { start: string; end: string }


export function isIsoDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
}


export function skuMonthStart(isoDate: string) {
  return isIsoDay(isoDate) ? `${isoDate.slice(0, 7)}-01` : ''
}


export function clampSkuDate(value: string, min: string, max: string) {
  if (!isIsoDay(value)) return isIsoDay(min) ? min : max
  if (isIsoDay(min) && value < min) return min
  if (isIsoDay(max) && value > max) return max
  return value
}


export function defaultSkuDateRange(fromDate: string, toDate: string): SkuDateRange {
  const end = isIsoDay(toDate) ? toDate : fromDate
  const min = isIsoDay(fromDate) ? fromDate : skuMonthStart(end)
  const start = clampSkuDate(skuMonthStart(end) || min, min, end)
  return { start, end: clampSkuDate(end, min, end) }
}


export function skuRangeLabel(start: string, end: string, today = '') {
  const label = (day: string) => (isIsoDay(day) ? skuPeriodLabel(day, '', today) : day)
  if (!start && !end) return '选择日期'
  if (start === end) return label(start)
  return `${label(start)} – ${label(end)}`
}


export function skuDaysInRange(periods: string[], start: string, end: string) {
  if (!isIsoDay(start) || !isIsoDay(end)) return []
  const from = start <= end ? start : end
  const to = start <= end ? end : start
  return periods.filter((period) => isSkuDayPeriod(period) && period >= from && period <= to)
}


export function pagedSkuDays(days: string[], page: number) {
  const size = SKU_DAY_PAGE_SIZE
  const total = days.length
  const pageCount = Math.max(1, Math.ceil(total / size) || 1)
  const current = Math.min(Math.max(1, page), pageCount)
  const offset = (current - 1) * size
  return { page: current, pageCount, pageSize: size, total, days: days.slice(offset, offset + size) }
}


export function personHasSkuInPeriods(person: MonthlySkuPerson, indexes: number[]) {
  return indexes.some((index) => (person.submitted[index] ?? 0) > 0
    || (person.approved[index] ?? 0) > 0
    || (person.ordered[index] ?? 0) > 0
    || (person.produced[index] ?? 0) > 0)
}


export function skuPageRangeLabel(days: string[], today = '') {
  if (days.length === 0) return ''
  const newest = days[0] ?? ''
  const oldest = days[days.length - 1] ?? newest
  return skuRangeLabel(oldest, newest, today)
}
