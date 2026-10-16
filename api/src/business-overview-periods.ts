

export const OVERVIEW_RANGES = ['today', '7d', '30d', 'all'] as const

export const OVERVIEW_MONTH_GRAIN_AFTER_DAYS = 62


export type OverviewRange = (typeof OVERVIEW_RANGES)[number]

export type OverviewDailyGrain = 'day' | 'month'


export function isOverviewRange(value: unknown): value is OverviewRange {
  return value === 'today' || value === '7d' || value === '30d' || value === 'all'
}


export function enumerateIsoDates(fromDate: string, toDate: string) {
  if (fromDate > toDate) return [toDate]
  const days = [fromDate]
  let day = fromDate
  while (day < toDate) {
    day = shiftIsoDate(day, 1)
    days.push(day)
    if (days.length > 4000) break
  }
  return days
}


export function monthStartDates(fromDate: string, toDate: string) {
  const first = `${fromDate.slice(0, 7)}-01`
  const last = `${toDate.slice(0, 7)}-01`
  const months = [first]
  let cursor = first
  while (cursor < last) {
    const year = Number(cursor.slice(0, 4))
    const month = Number(cursor.slice(5, 7))
    cursor = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
    months.push(cursor)
    if (months.length > 240) break
  }
  return months
}


export function dayCount(fromDate: string, toDate: string) {
  const matchFrom = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDate)
  const matchTo = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDate)
  if (!matchFrom || !matchTo) return 1
  const fromUtc = Date.UTC(Number(matchFrom[1]), Number(matchFrom[2]) - 1, Number(matchFrom[3]))
  const toUtc = Date.UTC(Number(matchTo[1]), Number(matchTo[2]) - 1, Number(matchTo[3]))
  return Math.max(1, Math.round((toUtc - fromUtc) / 86_400_000) + 1)
}


export function overviewDailyGrain(range: OverviewRange, fromDate: string, toDate: string): OverviewDailyGrain {
  return range === 'all' && dayCount(fromDate, toDate) > OVERVIEW_MONTH_GRAIN_AFTER_DAYS ? 'month' : 'day'
}


export function shanghaiDate(now: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}


export function shiftIsoDate(isoDate: string, days: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!match) throw new Error('invalid date')
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  utc.setUTCDate(utc.getUTCDate() + days)
  return utc.toISOString().slice(0, 10)
}


export function overviewWindow(range: OverviewRange, now = new Date(), fromDateOverride?: string) {
  const toDate = shanghaiDate(now)
  if (range === 'all') {
    const fromDate = fromDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(fromDateOverride) && fromDateOverride <= toDate
      ? fromDateOverride
      : toDate
    const grain = overviewDailyGrain(range, fromDate, toDate)
    const days = grain === 'month' ? monthStartDates(fromDate, toDate) : enumerateIsoDates(fromDate, toDate)
    return { range, fromDate, toDate, days, grain }
  }
  const span = range === 'today' ? 0 : range === '7d' ? 6 : 29
  const fromDate = shiftIsoDate(toDate, -span)
  return { range, fromDate, toDate, days: enumerateIsoDates(fromDate, toDate), grain: 'day' as const }
}


export function previousWindow(range: OverviewRange, now = new Date()) {
  if (range === 'all') {
    const toDate = shanghaiDate(now)
    return { range, fromDate: toDate, toDate, days: [] as string[], grain: 'day' as const }
  }
  const current = overviewWindow(range, now)
  const span = dayCount(current.fromDate, current.toDate)
  const toDate = shiftIsoDate(current.fromDate, -1)
  const fromDate = shiftIsoDate(toDate, -(span - 1))
  return { range, fromDate, toDate, days: enumerateIsoDates(fromDate, toDate), grain: 'day' as const }
}
