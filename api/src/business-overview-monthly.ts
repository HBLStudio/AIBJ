import { enumerateIsoDates, monthStartDates, type OverviewRosterPerson } from './business-overview.js'

function monthKey(date: string) {
  return date.slice(0, 7)
}

function lastIsoDateOfMonth(month: string) {
  const year = Number(month.slice(0, 4))
  const monthNumber = Number(month.slice(5, 7))
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
}

function clampIsoDate(value: string, min: string, max: string) {
  if (value < min) return min
  if (value > max) return max
  return value
}

export type MonthlySkuCount = {
  grain: string
  unionId: string
  name: string
  avatarUrl: string | null
  total: number
}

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

type MetricField = 'submitted' | 'approved' | 'ordered' | 'produced'
type PersonDraft = MonthlySkuPerson & { fromRoster: boolean }

function asNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function emptyMetrics(periodCount: number): Pick<MonthlySkuPerson, MetricField> {
  const zeros = () => periodCount > 0 ? Array.from({ length: periodCount }, () => 0) : []
  return { submitted: zeros(), approved: zeros(), ordered: zeros(), produced: zeros() }
}

function addMetric(target: number[], source: number[]) {
  for (let index = 0; index < target.length; index += 1) target[index] += source[index] ?? 0
}

export function skuBoardPeriods(fromDate: string, toDate: string) {
  const periods: string[] = []
  for (const month of monthStartDates(fromDate, toDate).map(monthKey).reverse()) {
    const dayStart = clampIsoDate(`${month}-01`, fromDate, toDate)
    const dayEnd = clampIsoDate(lastIsoDateOfMonth(month), fromDate, toDate)
    periods.push(...enumerateIsoDates(dayStart, dayEnd).reverse())
    periods.push(month)
  }
  return periods
}

function resolveIdentity(count: MonthlySkuCount, roster: OverviewRosterPerson[]) {
  if (count.unionId) {
    const known = roster.find((person) => person.unionId === count.unionId)
    return {
      unionId: count.unionId,
      name: known?.name || count.name || '未分配',
      avatarUrl: known?.avatarUrl || count.avatarUrl,
    }
  }
  const name = count.name || '未分配'
  if (name !== '未分配') {
    const matches = roster.filter((person) => person.name === name)
    if (matches.length === 1 && matches[0]) {
      return {
        unionId: matches[0].unionId,
        name: matches[0].name,
        avatarUrl: matches[0].avatarUrl || count.avatarUrl,
      }
    }
  }
  return { unionId: '', name, avatarUrl: count.avatarUrl }
}

function peopleFor(
  periods: string[],
  roster: OverviewRosterPerson[],
  metrics: Array<{ counts: MonthlySkuCount[]; field: MetricField }>,
  currentMonth: string,
): MonthlySkuPerson[] {
  const indexOf = new Map(periods.map((period, index) => [period, index]))
  const rows = new Map<string, PersonDraft>()
  const ensure = (unionId: string, name: string, avatarUrl: string | null, fromRoster: boolean) => {
    const key = unionId || `:${name || '未分配'}`
    const existing = rows.get(key)
    if (existing) {
      if (fromRoster) {
        existing.name = name || existing.name
        existing.avatarUrl = avatarUrl || existing.avatarUrl
        existing.fromRoster = true
      } else if (!existing.avatarUrl && avatarUrl) {
        existing.avatarUrl = avatarUrl
      }
      if (unionId && !existing.unionId) existing.unionId = unionId
      return existing
    }
    const created: PersonDraft = {
      unionId: unionId || null,
      name: name || '未分配',
      avatarUrl,
      ...emptyMetrics(periods.length),
      fromRoster,
    }
    rows.set(key, created)
    return created
  }
  const add = (counts: MonthlySkuCount[], field: MetricField) => {
    for (const count of counts) {
      const total = asNumber(count.total)
      if (total <= 0) continue
      const index = indexOf.get(count.grain)
      if (index === undefined) continue
      const identity = resolveIdentity(count, roster)
      const row = ensure(identity.unionId, identity.name, identity.avatarUrl, Boolean(identity.unionId && roster.some((person) => person.unionId === identity.unionId)))
      row[field][index] += total
    }
  }
  for (const metric of metrics) add(metric.counts, metric.field)
  for (const [key, row] of [...rows.entries()]) {
    if (row.unionId || row.name === '未分配') continue
    const named = [...rows.values()].find((other) => other !== row && other.unionId && other.name === row.name)
    if (!named) continue
    addMetric(named.submitted, row.submitted)
    addMetric(named.approved, row.approved)
    addMetric(named.ordered, row.ordered)
    addMetric(named.produced, row.produced)
    if (!named.avatarUrl) named.avatarUrl = row.avatarUrl
    rows.delete(key)
  }
  const monthIndex = Math.max(0, periods.indexOf(currentMonth))
  const hasCounts = (row: MonthlySkuPerson) => row.submitted.some((value) => value > 0)
    || row.approved.some((value) => value > 0)
    || row.ordered.some((value) => value > 0)
    || row.produced.some((value) => value > 0)
  return [...rows.values()]
    .filter(hasCounts)
    .map(({ fromRoster: _fromRoster, ...person }) => person)
    .sort((left, right) => {
      if (left.name === '未分配' && right.name !== '未分配') return 1
      if (right.name === '未分配' && left.name !== '未分配') return -1
      return right.submitted[monthIndex] - left.submitted[monthIndex]
        || right.approved[monthIndex] - left.approved[monthIndex]
        || right.ordered[monthIndex] - left.ordered[monthIndex]
        || right.produced[monthIndex] - left.produced[monthIndex]
        || left.name.localeCompare(right.name, 'zh')
    })
}

export function assembleMonthlySku(input: {
  fromDate: string
  toDate: string
  quoterSubmitted: MonthlySkuCount[]
  quoterApproved: MonthlySkuCount[]
  salesSubmitted: MonthlySkuCount[]
  salesOrdered: MonthlySkuCount[]
  salesProduced: MonthlySkuCount[]
  roster: OverviewRosterPerson[]
}): OverviewMonthlySku {
  const periods = skuBoardPeriods(input.fromDate, input.toDate)
  const currentMonth = monthKey(input.toDate)
  return {
    fromDate: input.fromDate,
    toDate: input.toDate,
    periods,
    quoters: peopleFor(periods, input.roster, [
      { counts: input.quoterSubmitted, field: 'submitted' },
      { counts: input.quoterApproved, field: 'approved' },
    ], currentMonth),
    salespeople: peopleFor(periods, input.roster, [
      { counts: input.salesSubmitted, field: 'submitted' },
      { counts: input.salesOrdered, field: 'ordered' },
      { counts: input.salesProduced, field: 'produced' },
    ], currentMonth),
  }
}
