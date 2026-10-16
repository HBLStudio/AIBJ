import { useId, useState } from 'react'
import {
  APPROVED_SERIES_COLOR,
  CREATED_SERIES_COLOR,
  RETURNED_SERIES_COLOR,
  trendYTicks,
  type OverviewDailyGrain,
  type OverviewDay,
} from './businessOverviewModel'

export type TrendSeries = {
  key: string
  label: string
  color: string
  width: number
  value: (point: OverviewDay) => number
}

export const QUOTE_TREND_SERIES: TrendSeries[] = [
  { key: 'created', label: '新增', color: CREATED_SERIES_COLOR, width: 2.5, value: (point) => point.quotesCreated },
  { key: 'approved', label: '通过', color: APPROVED_SERIES_COLOR, width: 2.5, value: (point) => point.quotesApproved },
  { key: 'returned', label: '退回', color: RETURNED_SERIES_COLOR, width: 2, value: (point) => point.quotesReturned },
]

export const LABOR_TREND_SERIES: TrendSeries[] = [
  { key: 'created', label: '新增', color: CREATED_SERIES_COLOR, width: 2.5, value: (point) => point.laborCreated },
  { key: 'approved', label: '通过', color: APPROVED_SERIES_COLOR, width: 2.5, value: (point) => point.laborApproved },
]

const VIEW_W = 640
const VIEW_H = 126
const PAD_L = 36
const PAD_R = 12
const PAD_T = 10
const PAD_B = 22

function xAt(index: number, count: number) {
  if (count <= 1) return PAD_L + (VIEW_W - PAD_L - PAD_R) / 2
  return PAD_L + (index / (count - 1)) * (VIEW_W - PAD_L - PAD_R)
}

function yAt(value: number, peak: number) {
  const height = VIEW_H - PAD_T - PAD_B
  return PAD_T + height - (value / peak) * height
}

function linePath(values: number[], peak: number) {
  return values.map((value, index) => `${index === 0 ? 'M' : 'L'}${xAt(index, values.length).toFixed(1)} ${yAt(value, peak).toFixed(1)}`).join(' ')
}

function areaPath(values: number[], peak: number) {
  const baseline = (PAD_T + (VIEW_H - PAD_T - PAD_B)).toFixed(1)
  const first = xAt(0, values.length).toFixed(1)
  const last = xAt(values.length - 1, values.length).toFixed(1)
  return `${linePath(values, peak)} L${last} ${baseline} L${first} ${baseline} Z`
}

function pointLabel(iso: string, toDate: string, grain: OverviewDailyGrain) {
  if (grain === 'month') {
    const [year, month] = iso.split('-')
    return `${Number(year)}/${Number(month)}`
  }
  if (iso === toDate) return '今天'
  const [, month, day] = iso.split('-')
  return `${Number(month)}/${Number(day)}`
}

function labelIndexes(count: number) {
  if (count <= 7) return Array.from({ length: count }, (_, index) => index)
  return Array.from({ length: 5 }, (_, slot) => Math.round((slot / 4) * (count - 1)))
}

function nearestIndex(clientX: number, width: number, left: number, count: number) {
  if (width <= 0 || count <= 1) return 0
  const x = Math.min(1, Math.max(0, (clientX - left) / width)) * VIEW_W
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index < count; index += 1) {
    const distance = Math.abs(xAt(index, count) - x)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  }
  return best
}

export function DailyTrend({
  title,
  points,
  toDate,
  series,
  grain = 'day',
}: {
  title: string
  points: OverviewDay[]
  toDate: string
  series: TrendSeries[]
  grain?: OverviewDailyGrain
}) {
  const [selected, setSelected] = useState(() => Math.max(0, points.length - 1))
  const gradientId = `trend-fill-${useId().replace(/:/g, '')}`
  const index = Math.min(selected, Math.max(0, points.length - 1))
  const current = points[index]
  const peak = Math.max(1, ...points.flatMap((point) => series.map((item) => item.value(point))))
  const yTicks = trendYTicks(peak)
  const pick = (event: { clientX: number; currentTarget: SVGSVGElement }) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    setSelected(nearestIndex(event.clientX, bounds.width, bounds.left, points.length))
  }
  const primary = series[0]
  return <div>
    <div className="flex flex-wrap items-center justify-end gap-3 text-xs text-[#607078]">
      {series.map((item) => <span key={item.key} className="inline-flex items-center gap-1.5">
        <i className={item.key === 'approved' ? 'size-2 rounded-[1px]' : 'size-2 rounded-full'} style={{ background: item.color }} />
        {item.label}
      </span>)}
    </div>
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      role="img"
      aria-label={title}
      className="mt-1 h-28 w-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]"
      tabIndex={0}
      onMouseMove={pick}
      onClick={pick}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') setSelected((value) => Math.max(0, Math.min(value, points.length - 1) - 1))
        if (event.key === 'ArrowRight') setSelected((value) => Math.min(points.length - 1, value + 1))
      }}
    >
      <defs>
        {primary ? <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={primary.color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={primary.color} stopOpacity="0.03" />
        </linearGradient> : null}
      </defs>
      {yTicks.map((tick) => <g key={tick}>
        <line x1={PAD_L} x2={VIEW_W - PAD_R} y1={yAt(tick, peak)} y2={yAt(tick, peak)} stroke="#e4ecec" />
        <text x={PAD_L - 8} y={yAt(tick, peak) + 3} textAnchor="end" fill="#607078" fontSize="11">{tick}</text>
      </g>)}
      {current ? <line x1={xAt(index, points.length)} x2={xAt(index, points.length)} y1={PAD_T} y2={yAt(0, peak)} stroke="#d5e3df" strokeDasharray="3 3" /> : null}
      {primary ? <path d={areaPath(points.map(primary.value), peak)} fill={`url(#${gradientId})`} /> : null}
      {series.map((item) => <path key={item.key} data-series={item.key} d={linePath(points.map(item.value), peak)} fill="none" stroke={item.color} strokeWidth={item.width} strokeLinejoin="round" strokeLinecap="round" />)}
      {current ? series.map((item) => item.key === 'approved'
        ? <rect key={item.key} x={xAt(index, points.length) - 3.5} y={yAt(item.value(current), peak) - 3.5} width="7" height="7" rx="1.2" fill={item.color} />
        : <circle key={item.key} cx={xAt(index, points.length)} cy={yAt(item.value(current), peak)} r="3.5" fill={item.color} />) : null}
      {labelIndexes(points.length).map((labelIndex) => <text key={points[labelIndex]?.date ?? labelIndex} x={xAt(labelIndex, points.length)} y={VIEW_H - 6} textAnchor="middle" fill="#607078" fontSize="11">{points[labelIndex] ? pointLabel(points[labelIndex].date, toDate, grain) : ''}</text>)}
    </svg>
    <p className="mt-1 text-sm text-[#40525b]">{current ? `${pointLabel(current.date, toDate, grain)} · ${series.map((item) => `${item.label} ${item.value(current)}`).join(' · ')}` : ''}</p>
  </div>
}
