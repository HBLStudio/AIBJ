import type { OverviewMonthlySku } from './businessOverviewSku'
import { completeMonthlySku, numberOr } from './businessOverviewSku'
export { clampSkuDate, completeMonthlySku, defaultSkuDateRange, isSkuDayPeriod, isSkuMonthPeriod, monthlyLabel, pagedSkuDays, personHasSkuInPeriods, SKU_DAY_PAGE_SIZE, skuDaysInRange, skuMonthOf, skuMonthStart, skuPageRangeLabel, skuPeriodLabel, skuRangeLabel } from './businessOverviewSku'
export type { MonthlySkuPerson, OverviewMonthlySku, SkuDateRange } from './businessOverviewSku'
export type OverviewRange = 'today' | '7d' | '30d' | 'all'
export type OverviewDailyGrain = 'day' | 'month'

export type OverviewPerson = {
  unionId: string | null
  name: string
  avatarUrl: string | null
  byDay: number[]
  total: number
}

export type OverviewMixRow = { material: string; style: string; total: number }
export type OverviewMixDailyRow = { date: string; material: string; style: string; total: number }
export type OverviewRankItem = {
  name: string
  total: number
  unionId?: string | null
  avatarUrl?: string | null
}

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

export type OverviewSummary = {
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

export type OverviewDay = {
  date: string
  quotesCreated: number
  quotesApproved: number
  quotesReturned: number
  laborCreated: number
  laborApproved: number
}

export type OverviewPayload = {
  generatedAt: string
  range: OverviewRange
  fromDate: string
  toDate: string
  days: string[]
  dailyGrain: OverviewDailyGrain
  summary: OverviewSummary
  previous: OverviewSummary
  daily: OverviewDay[]
  backlog: OverviewBacklog
  backlogStages: OverviewBacklogStages
  mix: OverviewMixRow[]
  mixDaily: OverviewMixDailyRow[]
  salespeople: OverviewPerson[]
  orderSalespeople: OverviewPerson[]
  quoters: OverviewPerson[]
  monthlySku: OverviewMonthlySku
}

export const RANK_LIMIT = 8
export const PROCESS_STAGE_ORDER: OverviewStageId[] = ['businessConfirmation', 'quoteReview', 'laborBossReview', 'contractNotIssued']
export const BOSS_STAGE_ORDER: OverviewStageId[] = ['laborBossReview', 'businessConfirmation', 'quoteReview', 'contractNotIssued']

export const STAGE_LABELS: Record<OverviewStageId, string> = {
  businessConfirmation: '业务确认',
  quoteReview: '报价审核',
  laborBossReview: '老板审核',
  contractNotIssued: '合同未下发',
}

export const LABOR_BOSS_REVIEW_HREF = `/labor-fee?status=${encodeURIComponent('老板审核')}`
export const RETURN_COLOR = '#e11d48'
export const WARNING_COLOR = '#825e2d'
export const POSITIVE_COLOR = '#087f68'
export const NEUTRAL_DELTA_COLOR = '#607078'
export const CREATED_SERIES_COLOR = '#0d9f75'
export const APPROVED_SERIES_COLOR = '#2563eb'
export const RETURNED_SERIES_COLOR = WARNING_COLOR
export const RANK_COLORS = {
  material: '#0d9f75',
  style: '#7c3aed',
  combo: '#d97706',
  sales: '#0891b2',
  orders: '#ea580c',
  quoters: '#2563eb',
} as const
export const WEEKDAY_WAIT_MS = 2 * 24 * 60 * 60 * 1000
export const LONG_WAIT_LABEL = '等得较久'

export function completeBacklogStages(input?: Partial<OverviewBacklogStages> | null): OverviewBacklogStages {
  const stage = (value?: OverviewBacklogStage | null): OverviewBacklogStage => ({
    oldestEnteredAt: typeof value?.oldestEnteredAt === 'string' && value.oldestEnteredAt ? value.oldestEnteredAt : null,
    holderName: typeof value?.holderName === 'string' && value.holderName ? value.holderName : null,
  })
  return {
    businessConfirmation: stage(input?.businessConfirmation),
    quoteReview: stage(input?.quoteReview),
    laborBossReview: stage(input?.laborBossReview),
    contractNotIssued: stage(input?.contractNotIssued),
  }
}
const hoursOrNull = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function completeSummary(input?: Partial<OverviewSummary> | null): OverviewSummary {
  return {
    quotesCreated: numberOr(input?.quotesCreated, 0),
    quotesApproved: numberOr(input?.quotesApproved, 0),
    quotesReturned: numberOr(input?.quotesReturned, 0),
    avgApproveHours: hoursOrNull(input?.avgApproveHours),
    newCustomers: numberOr(input?.newCustomers, 0),
    laborCreated: numberOr(input?.laborCreated, 0),
    laborApproved: numberOr(input?.laborApproved, 0),
    laborAvgApproveHours: hoursOrNull(input?.laborAvgApproveHours),
    productionOrders: numberOr(input?.productionOrders, 0),
  }
}

export function completeOverview(input: OverviewPayload): OverviewPayload {
  const backlog = input.backlog
  return {
    ...input,
    days: input.days ?? [],
    dailyGrain: input.dailyGrain === 'month' ? 'month' : 'day',
    summary: completeSummary(input.summary),
    previous: completeSummary(input.previous),
    daily: (input.daily ?? []).map((point) => ({
      date: point.date,
      quotesCreated: numberOr(point.quotesCreated, 0),
      quotesApproved: numberOr(point.quotesApproved, 0),
      quotesReturned: numberOr(point.quotesReturned, 0),
      laborCreated: numberOr(point.laborCreated, 0),
      laborApproved: numberOr(point.laborApproved, 0),
    })),
    backlog: {
      businessConfirmation: numberOr(backlog?.businessConfirmation, 0),
      quoteReview: numberOr(backlog?.quoteReview, 0),
      laborBossReview: numberOr(backlog?.laborBossReview, 0),
      contractNotIssued: numberOr(backlog?.contractNotIssued, 0),
    },
    backlogStages: completeBacklogStages(input.backlogStages),
    mix: input.mix ?? [],
    mixDaily: (input.mixDaily ?? []).flatMap((row) => {
      const date = typeof row.date === 'string' ? row.date : ''
      const total = numberOr(row.total, 0)
      if (!date || total <= 0) return []
      return [{
        date,
        material: typeof row.material === 'string' ? row.material : '',
        style: typeof row.style === 'string' ? row.style : '',
        total,
      }]
    }),
    salespeople: input.salespeople ?? [],
    orderSalespeople: input.orderSalespeople ?? [],
    quoters: input.quoters ?? [],
    monthlySku: completeMonthlySku(input.monthlySku),
  }
}

export const UNASSIGNED_NAME = '未分配'
export const UNASSIGNED_RANK_COLOR = '#607078'

export function isUnassignedRankName(name: string) {
  return name === UNASSIGNED_NAME
}

export function showPeriodDelta(range: OverviewRange) {
  return range !== 'all'
}

export function periodDeltaBaseline(range: OverviewRange) {
  if (range === 'today') return '较昨日'
  if (range === '7d') return '较前7天'
  if (range === '30d') return '较前30天'
  return ''
}

function arrowMagnitude(diff: number, text: string) {
  if (diff === 0 || !text) return ''
  return `${diff > 0 ? '↑' : '↓'}${text.replace(/^[+-]/, '')}`
}

export function periodDelta(current: number, previous: number) {
  const diff = current - previous
  if (diff === 0) return ''
  return arrowMagnitude(diff, String(Math.abs(diff)))
}

export function formatHours(hours: number | null) {
  if (hours === null) return '—'
  const rounded = Math.round(hours * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

export function hoursDelta(current: number | null, previous: number | null) {
  if (current === null || previous === null) return ''
  const diff = Math.round((current - previous) * 10) / 10
  if (diff === 0) return ''
  const text = Number.isInteger(diff) ? String(Math.abs(diff)) : Math.abs(diff).toFixed(1)
  return arrowMagnitude(diff, text)
}

export function trendYTicks(peak: number) {
  const top = Math.max(1, peak)
  if (top <= 1) return [top, 0]
  const target = top / 2
  const mag = 10 ** Math.floor(Math.log10(target))
  const ticks = [1, 2, 2.5, 5, 10]
    .map((step) => step * mag)
    .filter((value) => value > 0 && value < top)
  if (ticks.length === 0) return [top, 0]
  const mid = ticks.reduce((best, value) => (Math.abs(value - target) < Math.abs(best - target) ? value : best))
  return [top, mid, 0]
}

export type OverviewDeltaKind = 'created' | 'approved' | 'returned' | 'hours'

export function periodDeltaTone(kind: OverviewDeltaKind, current: number, previous: number) {
  const diff = current - previous
  if (diff === 0) return NEUTRAL_DELTA_COLOR
  if (kind === 'returned') return diff > 0 ? WARNING_COLOR : POSITIVE_COLOR
  if (kind === 'hours') return diff > 0 ? RETURN_COLOR : POSITIVE_COLOR
  return diff > 0 ? POSITIVE_COLOR : RETURN_COLOR
}

function rankByName(totals: Map<string, number>): OverviewRankItem[] {
  return [...totals.entries()]
    .filter(([, total]) => total > 0)
    .map(([name, total]) => ({ name, total }))
    .sort((left, right) => right.total - left.total || left.name.localeCompare(right.name, 'zh'))
}

export function materialRanking(mix: OverviewMixRow[]) {
  const totals = new Map<string, number>()
  for (const row of mix) {
    if (row.total <= 0 || !row.material) continue
    totals.set(row.material, (totals.get(row.material) ?? 0) + row.total)
  }
  return rankByName(totals)
}

export function styleRanking(mix: OverviewMixRow[]) {
  const totals = new Map<string, number>()
  for (const row of mix) {
    if (row.total <= 0 || !row.style) continue
    totals.set(row.style, (totals.get(row.style) ?? 0) + row.total)
  }
  return rankByName(totals)
}

export function comboRanking(mix: OverviewMixRow[]) {
  return mix
    .filter((row) => row.total > 0 && (row.material || row.style))
    .map((row) => ({ name: `${row.material} ${row.style}`.trim(), total: row.total }))
    .sort((left, right) => right.total - left.total || left.name.localeCompare(right.name, 'zh'))
}

export function topRanked<T>(items: T[], limit = RANK_LIMIT) {
  return items.slice(0, limit)
}

export function rankedPeople<T extends { total: number }>(people: T[]) {
  return people.filter((person) => person.total > 0)
}

export function backlogTotal(backlog: OverviewBacklog) {
  return backlog.businessConfirmation + backlog.quoteReview + backlog.laborBossReview + backlog.contractNotIssued
}

export function backlogStageOrder(bossFirst: boolean): OverviewStageId[] {
  return bossFirst ? BOSS_STAGE_ORDER : PROCESS_STAGE_ORDER
}

function shiftIsoDate(isoDate: string, days: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!match) return isoDate
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  utc.setUTCDate(utc.getUTCDate() + days)
  return utc.toISOString().slice(0, 10)
}

export function shanghaiDate(now: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

function isShanghaiWeekday(instant: Date) {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(instant)
  return weekday !== 'Sat' && weekday !== 'Sun'
}

export function shanghaiWeekdayMillis(from: Date, to: Date) {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) return 0
  let total = 0
  let day = shanghaiDate(from)
  const last = shanghaiDate(to)
  while (day <= last) {
    const dayStart = new Date(`${day}T00:00:00+08:00`)
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000)
    if (isShanghaiWeekday(dayStart)) {
      const start = from > dayStart ? from : dayStart
      const end = to < dayEnd ? to : dayEnd
      if (end > start) total += end.getTime() - start.getTime()
    }
    if (day === last) break
    const next = shiftIsoDate(day, 1)
    if (next === day) break
    day = next
  }
  return total
}

export function waitedLongerThanWeekdays(enteredAt: string | null, now = new Date()) {
  if (!enteredAt) return false
  const from = new Date(enteredAt)
  if (Number.isNaN(from.getTime())) return false
  return shanghaiWeekdayMillis(from, now) > WEEKDAY_WAIT_MS
}

export function stageAgeCaption(oldestEnteredAt: string | null, now = new Date()) {
  if (!oldestEnteredAt) return null
  const from = new Date(oldestEnteredAt)
  if (Number.isNaN(from.getTime())) return null
  const ms = now.getTime() - from.getTime()
  if (ms < 60 * 60 * 1000) return '不到 1 小时'
  const hours = Math.floor(ms / (60 * 60 * 1000))
  if (hours < 24) return `已停 ${hours} 小时`
  return `已停 ${Math.floor(hours / 24)} 天`
}
