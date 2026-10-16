import { normalizeMaterial, normalizeStyle } from '../../shared/quote-product-options.js'
import type { OverviewMonthlySku } from './business-overview-monthly.js'
import type { OverviewDailyGrain, OverviewRange } from './business-overview-periods.js'
export { enumerateIsoDates, isOverviewRange, monthStartDates, OVERVIEW_MONTH_GRAIN_AFTER_DAYS, OVERVIEW_RANGES, overviewDailyGrain, overviewWindow, previousWindow, shanghaiDate, shiftIsoDate } from './business-overview-periods.js'
export type { OverviewDailyGrain, OverviewRange } from './business-overview-periods.js'

export type OverviewPerson = {
  unionId: string | null
  name: string
  avatarUrl: string | null
  byDay: number[]
  total: number
}

export type OverviewMixRow = { material: string; style: string; total: number }
export type OverviewMixCount = OverviewMixRow & { day?: string }
export type OverviewMixDailyRow = { date: string; material: string; style: string; total: number }

export type OverviewStageId = 'businessConfirmation' | 'quoteReview' | 'laborBossReview' | 'contractNotIssued'

export type OverviewBacklogStage = {
  oldestEnteredAt: string | null
  holderName: string | null
}

export type OverviewBacklog = {
  businessConfirmation: number
  quoteReview: number
  laborBossReview: number
  contractNotIssued: number
}

export type OverviewBacklogStages = Record<OverviewStageId, OverviewBacklogStage>

const OVERVIEW_STAGE_IDS: OverviewStageId[] = ['businessConfirmation', 'quoteReview', 'laborBossReview', 'contractNotIssued']

const emptyBacklogStages = (): OverviewBacklogStages => ({
  businessConfirmation: { oldestEnteredAt: null, holderName: null },
  quoteReview: { oldestEnteredAt: null, holderName: null },
  laborBossReview: { oldestEnteredAt: null, holderName: null },
  contractNotIssued: { oldestEnteredAt: null, holderName: null },
})

function isOverviewStageId(value: string): value is OverviewStageId {
  return OVERVIEW_STAGE_IDS.includes(value as OverviewStageId)
}

export function assembleBacklogStages(rows: Array<{
  overviewStage: string
  oldestEnteredAt: string | null
  holderName: string | null
}>): OverviewBacklogStages {
  const stages = emptyBacklogStages()
  for (const row of rows) {
    if (!isOverviewStageId(row.overviewStage)) continue
    stages[row.overviewStage] = {
      oldestEnteredAt: row.oldestEnteredAt,
      holderName: row.holderName ? row.holderName : '未分配',
    }
  }
  return stages
}

export type OverviewPrevious = {
  quotesCreated: number
  quotesApproved: number
  quotesReturned: number
  avgApproveHours: number | null
  newCustomers: number
  laborCreated: number
  laborApproved: number
  laborAvgApproveHours: number | null
  productionOrders: number
}

export type BusinessOverview = {
  generatedAt: string
  range: OverviewRange
  fromDate: string
  toDate: string
  days: string[]
  dailyGrain: OverviewDailyGrain
  summary: {
    quotesCreated: number
    quotesApproved: number
    quotesReturned: number
    avgApproveHours: number | null
    newCustomers: number
    laborCreated: number
    laborApproved: number
    laborAvgApproveHours: number | null
    productionOrders: number
  }
  previous: OverviewPrevious
  daily: Array<{
    date: string
    quotesCreated: number
    quotesApproved: number
    quotesReturned: number
    laborCreated: number
    laborApproved: number
  }>
  backlog: OverviewBacklog
  backlogStages: OverviewBacklogStages
  mix: OverviewMixRow[]
  mixDaily: OverviewMixDailyRow[]
  salespeople: OverviewPerson[]
  orderSalespeople: OverviewPerson[]
  quoters: OverviewPerson[]
  monthlySku: OverviewMonthlySku
}

export type OverviewCount = { day: string; unionId: string; name: string; total: number }
export type OverviewRosterPerson = { unionId: string; name: string; avatarUrl: string | null; sales: boolean; quoter: boolean }
export type OverviewDayCount = { day: string; total: number }

type PersonDraft = OverviewPerson & { fromRoster: boolean }

export function overviewAllowed(actingRole: string | null, roleCodes: readonly string[]) {
  if (actingRole) return actingRole === 'boss' || actingRole === 'super_admin'
  return roleCodes.includes('boss') || roleCodes.includes('super_admin')
}

function asNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function peopleFor(role: 'sales' | 'quoter', days: string[], roster: OverviewRosterPerson[], counts: OverviewCount[]): OverviewPerson[] {
  const rows = new Map<string, PersonDraft>()
  const ensure = (unionId: string, name: string, avatarUrl: string | null, fromRoster: boolean) => {
    const key = unionId || `:${name || '未分配'}`
    const existing = rows.get(key)
    if (existing) {
      if (fromRoster) {
        existing.name = name || existing.name
        existing.avatarUrl = avatarUrl
        existing.fromRoster = true
      }
      return existing
    }
    const created: PersonDraft = {
      unionId: unionId || null,
      name: name || '未分配',
      avatarUrl,
      byDay: days.map(() => 0),
      total: 0,
      fromRoster,
    }
    rows.set(key, created)
    return created
  }
  for (const person of roster) {
    if (!person.unionId) continue
    if (role === 'sales' ? !person.sales : !person.quoter) continue
    ensure(person.unionId, person.name, person.avatarUrl, true)
  }
  for (const count of counts) {
    const total = asNumber(count.total)
    if (total <= 0) continue
    const known = count.unionId ? roster.find((person) => person.unionId === count.unionId) : undefined
    const row = ensure(count.unionId, known?.name || count.name, known?.avatarUrl ?? null, Boolean(known))
    row.total += total
    const index = days.indexOf(count.day)
    if (index >= 0) row.byDay[index] += total
  }
  return [...rows.values()]
    .filter((row) => row.fromRoster || row.total > 0)
    .map(({ fromRoster: _fromRoster, ...person }) => person)
    .sort((left, right) => right.total - left.total || left.name.localeCompare(right.name, 'zh'))
}

function sumCounts(counts: OverviewCount[]) {
  return counts.reduce((total, count) => total + asNumber(count.total), 0)
}

function sumDays(counts: OverviewDayCount[]) {
  return counts.reduce((total, count) => total + asNumber(count.total), 0)
}

function dayTotal(counts: Array<{ day: string; total: number }>, day: string) {
  return counts.reduce((total, count) => total + (count.day === day ? asNumber(count.total) : 0), 0)
}

function monthTotal(counts: Array<{ day: string; total: number }>, monthDate: string) {
  const month = monthDate.slice(0, 7)
  return counts.reduce((total, count) => total + (count.day.startsWith(month) ? asNumber(count.total) : 0), 0)
}

function canonicalLabel(raw: string, normalize: (value: unknown) => string) {
  const trimmed = raw.trim()
  const normalized = normalize(trimmed)
  if (normalized) return normalized
  return trimmed || '未填写'
}

export function canonicalOverviewMix(rows: OverviewMixRow[]): OverviewMixRow[] {
  const merged = new Map<string, OverviewMixRow>()
  for (const row of rows) {
    const total = asNumber(row.total)
    if (total <= 0) continue
    const material = canonicalLabel(row.material, normalizeMaterial)
    const style = canonicalLabel(row.style, normalizeStyle)
    const key = `${material}\n${style}`
    const existing = merged.get(key)
    if (existing) existing.total += total
    else merged.set(key, { material, style, total })
  }
  return [...merged.values()].sort((left, right) => right.total - left.total || left.material.localeCompare(right.material, 'zh') || left.style.localeCompare(right.style, 'zh'))
}

function mixBucketDate(day: string | undefined, grain: OverviewDailyGrain) {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return ''
  return grain === 'month' ? `${day.slice(0, 7)}-01` : day
}

export function assembleOverviewMixDaily(
  rows: OverviewMixCount[],
  days: string[],
  grain: OverviewDailyGrain,
): OverviewMixDailyRow[] {
  const allowed = new Set(days)
  const merged = new Map<string, OverviewMixDailyRow>()
  for (const row of rows) {
    const total = asNumber(row.total)
    const date = mixBucketDate(row.day, grain)
    if (total <= 0 || !date || !allowed.has(date)) continue
    const material = canonicalLabel(row.material, normalizeMaterial)
    const style = canonicalLabel(row.style, normalizeStyle)
    const key = `${date}\n${material}\n${style}`
    const existing = merged.get(key)
    if (existing) existing.total += total
    else merged.set(key, { date, material, style, total })
  }
  return [...merged.values()].sort((left, right) => left.date.localeCompare(right.date) || right.total - left.total || left.material.localeCompare(right.material, 'zh') || left.style.localeCompare(right.style, 'zh'))
}

function roundHours(value: number | null) {
  if (value === null || !Number.isFinite(value)) return null
  return Math.round(value * 10) / 10
}

export function trimmedMean(values: readonly number[], trim = 0.05) {
  const sorted = values.filter((value) => Number.isFinite(value)).slice().sort((left, right) => left - right)
  const count = sorted.length
  if (count === 0) return null
  const drop = Math.floor(count * trim)
  const kept = sorted.slice(drop, count - drop)
  if (kept.length === 0) return null
  return kept.reduce((sum, value) => sum + value, 0) / kept.length
}

export function assembleBusinessOverview(input: {
  generatedAt: string
  window: {
    range: OverviewRange
    fromDate: string
    toDate: string
    days: string[]
    grain?: OverviewDailyGrain
  }
  created: OverviewCount[]
  approved: OverviewCount[]
  returned: OverviewDayCount[]
  laborCreated: OverviewDayCount[]
  laborApproved: OverviewDayCount[]
  orders: OverviewCount[]
  roster: OverviewRosterPerson[]
  previousCreated: OverviewCount[]
  previousApproved: OverviewCount[]
  previousReturned: OverviewDayCount[]
  previousLaborCreated: OverviewDayCount[]
  previousLaborApproved: OverviewDayCount[]
  previousOrders: OverviewCount[]
  avgApproveHours: number | null
  laborAvgApproveHours: number | null
  newCustomers: number
  previousAvgApproveHours: number | null
  previousLaborAvgApproveHours: number | null
  previousNewCustomers: number
  backlog: OverviewBacklog
  backlogStages?: OverviewBacklogStages
  mix: OverviewMixCount[]
  monthlySku?: OverviewMonthlySku
}): BusinessOverview {
  const { window } = input
  const grain = window.grain ?? 'day'
  const bucketTotal = grain === 'month' ? monthTotal : dayTotal
  return {
    generatedAt: input.generatedAt,
    range: window.range,
    fromDate: window.fromDate,
    toDate: window.toDate,
    days: window.days,
    dailyGrain: grain,
    summary: {
      quotesCreated: sumCounts(input.created),
      quotesApproved: sumCounts(input.approved),
      quotesReturned: sumDays(input.returned),
      avgApproveHours: roundHours(input.avgApproveHours),
      newCustomers: asNumber(input.newCustomers),
      laborCreated: sumDays(input.laborCreated),
      laborApproved: sumDays(input.laborApproved),
      laborAvgApproveHours: roundHours(input.laborAvgApproveHours),
      productionOrders: sumCounts(input.orders),
    },
    previous: {
      quotesCreated: sumCounts(input.previousCreated),
      quotesApproved: sumCounts(input.previousApproved),
      quotesReturned: sumDays(input.previousReturned),
      avgApproveHours: roundHours(input.previousAvgApproveHours),
      newCustomers: asNumber(input.previousNewCustomers),
      laborCreated: sumDays(input.previousLaborCreated),
      laborApproved: sumDays(input.previousLaborApproved),
      laborAvgApproveHours: roundHours(input.previousLaborAvgApproveHours),
      productionOrders: sumCounts(input.previousOrders),
    },
    daily: window.days.map((date) => ({
      date,
      quotesCreated: bucketTotal(input.created, date),
      quotesApproved: bucketTotal(input.approved, date),
      quotesReturned: bucketTotal(input.returned, date),
      laborCreated: bucketTotal(input.laborCreated, date),
      laborApproved: bucketTotal(input.laborApproved, date),
    })),
    backlog: {
      businessConfirmation: asNumber(input.backlog.businessConfirmation),
      quoteReview: asNumber(input.backlog.quoteReview),
      laborBossReview: asNumber(input.backlog.laborBossReview),
      contractNotIssued: asNumber(input.backlog.contractNotIssued),
    },
    backlogStages: input.backlogStages ?? emptyBacklogStages(),
    mix: canonicalOverviewMix(input.mix),
    mixDaily: assembleOverviewMixDaily(input.mix, window.days, grain),
    salespeople: peopleFor('sales', window.days, input.roster, input.created),
    orderSalespeople: peopleFor('sales', window.days, input.roster, input.orders),
    quoters: peopleFor('quoter', window.days, input.roster, input.approved),
    monthlySku: input.monthlySku ?? { fromDate: window.fromDate, toDate: window.toDate, periods: [], quoters: [], salespeople: [] },
  }
}
