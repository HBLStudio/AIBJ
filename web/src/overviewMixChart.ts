import {
  comboRanking,
  materialRanking,
  styleRanking,
  type OverviewMixDailyRow,
  type OverviewMixRow,
  type OverviewRankItem,
} from './businessOverviewModel'

export const MIX_PIE_SLICE_LIMIT = 6
export const MIX_TREND_SERIES_LIMIT = MIX_PIE_SLICE_LIMIT
export const MIX_OTHER_NAME = '其他'
export const MIX_OTHER_COLOR = '#607078'
export const MIX_SLICE_COLORS = ['#0d9f75', '#2563eb', '#d97706', '#7c3aed', '#e11d48', '#0891b2', '#65a30d', '#ea580c'] as const

export type MixTabId = 'material' | 'style' | 'combo'

export type MixSlice = {
  key: string
  name: string
  total: number
  percent: number
  color: string
  other: boolean
}

export type MixTrendSeries = {
  key: string
  label: string
  color: string
}

export type MixTrendPoint = {
  date: string
  values: Record<string, number>
}

export function mixRanking(mix: OverviewMixRow[], tabId: MixTabId) {
  if (tabId === 'style') return styleRanking(mix)
  if (tabId === 'combo') return comboRanking(mix)
  return materialRanking(mix)
}

export function mixRowName(row: Pick<OverviewMixRow, 'material' | 'style'>, tabId: MixTabId) {
  if (tabId === 'style') return row.style
  if (tabId === 'combo') return `${row.material} ${row.style}`.trim()
  return row.material
}

export function mixSliceColor(index: number, other = false) {
  if (other) return MIX_OTHER_COLOR
  return MIX_SLICE_COLORS[index % MIX_SLICE_COLORS.length] ?? MIX_OTHER_COLOR
}

export function formatMixPercent(percent: number) {
  if (!Number.isFinite(percent)) return '0%'
  const rounded = Math.round(percent * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`
}

function roundPercents(totals: number[], sum: number) {
  if (sum <= 0 || totals.length === 0) return totals.map(() => 0)
  const tenths = totals.map((total) => Math.round((total / sum) * 1000))
  const last = tenths.length - 1
  const head = tenths.slice(0, last).reduce((value, count) => value + count, 0)
  tenths[last] = 1000 - head
  return tenths.map((count) => count / 10)
}

export function mixShares(items: OverviewRankItem[], limit = MIX_PIE_SLICE_LIMIT): MixSlice[] {
  const ranked = items.filter((item) => item.total > 0 && item.name)
  const sum = ranked.reduce((total, item) => total + item.total, 0)
  if (sum <= 0) return []
  const head = ranked.slice(0, limit)
  const rest = ranked.slice(limit).reduce((total, item) => total + item.total, 0)
  const parts = rest > 0 ? [...head, { name: MIX_OTHER_NAME, total: rest }] : head
  const percents = roundPercents(parts.map((item) => item.total), sum)
  return parts.map((item, index) => {
    const other = rest > 0 && index === parts.length - 1
    return {
      key: other ? MIX_OTHER_NAME : item.name,
      name: item.name,
      total: item.total,
      percent: percents[index] ?? 0,
      color: mixSliceColor(index, other),
      other,
    }
  })
}

export function mixTrendSeries(items: OverviewRankItem[], limit = MIX_TREND_SERIES_LIMIT): MixTrendSeries[] {
  const ranked = items.filter((item) => item.total > 0 && item.name)
  const head = ranked.slice(0, limit)
  const rest = ranked.slice(limit).reduce((total, item) => total + item.total, 0)
  const series = head.map((item, index) => ({
    key: item.name,
    label: item.name,
    color: mixSliceColor(index),
  }))
  if (rest > 0) series.push({ key: MIX_OTHER_NAME, label: MIX_OTHER_NAME, color: MIX_OTHER_COLOR })
  return series
}

export function mixTrendPoints(
  days: string[],
  mixDaily: OverviewMixDailyRow[],
  tabId: MixTabId,
  series: MixTrendSeries[],
): MixTrendPoint[] {
  const named = new Set(series.filter((item) => item.key !== MIX_OTHER_NAME).map((item) => item.key))
  const includeOther = series.some((item) => item.key === MIX_OTHER_NAME)
  return days.map((date) => {
    const values: Record<string, number> = {}
    for (const item of series) values[item.key] = 0
    for (const row of mixDaily) {
      if (row.date !== date || row.total <= 0) continue
      const name = mixRowName(row, tabId)
      if (!name) continue
      if (named.has(name)) values[name] = (values[name] ?? 0) + row.total
      else if (includeOther) values[MIX_OTHER_NAME] = (values[MIX_OTHER_NAME] ?? 0) + row.total
    }
    return { date, values }
  })
}

export const MIX_TREND_VIEW_H = 180
export const MIX_TREND_PAD_L = 36
export const MIX_TREND_PAD_R = 22
export const MIX_TREND_PAD_T = 22
export const MIX_TREND_PAD_B = 24

export function mixTrendShowDayValues(visibleCount: number) {
  return visibleCount === 1
}

export function mixTrendXAt(
  index: number,
  count: number,
  width: number,
  padL = MIX_TREND_PAD_L,
  padR = MIX_TREND_PAD_R,
) {
  if (count <= 1) return padL + (width - padL - padR) / 2
  return padL + (index / (count - 1)) * (width - padL - padR)
}

export function mixTrendClientToViewX(clientX: number, boundsLeft: number, boundsWidth: number, viewW: number) {
  if (boundsWidth <= 0) return 0
  return Math.min(1, Math.max(0, (clientX - boundsLeft) / boundsWidth)) * viewW
}

export function mixTrendPointerInView(viewX: number, viewW: number) {
  return viewX >= 0 && viewX <= viewW
}

export function mixTrendNearestIndex(
  viewX: number,
  count: number,
  width: number,
  padL = MIX_TREND_PAD_L,
  padR = MIX_TREND_PAD_R,
) {
  if (width <= 0 || count <= 1) return 0
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index < count; index += 1) {
    const distance = Math.abs(mixTrendXAt(index, count, width, padL, padR) - viewX)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  }
  return best
}
