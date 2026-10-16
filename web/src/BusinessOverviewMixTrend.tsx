import { useLayoutEffect, useRef, useState } from 'react'
import { trendYTicks, type OverviewDailyGrain } from './businessOverviewModel'
import {
  MIX_OTHER_NAME,
  MIX_TREND_PAD_B,
  MIX_TREND_PAD_L,
  MIX_TREND_PAD_R,
  MIX_TREND_PAD_T,
  MIX_TREND_VIEW_H,
  mixTrendClientToViewX,
  mixTrendNearestIndex,
  mixTrendPointerInView,
  mixTrendShowDayValues,
  mixTrendXAt,
  type MixTrendPoint,
  type MixTrendSeries,
} from './overviewMixChart'

const DEFAULT_W = 640

function yAt(value: number, peak: number) {
  const height = MIX_TREND_VIEW_H - MIX_TREND_PAD_T - MIX_TREND_PAD_B
  return MIX_TREND_PAD_T + height - (value / peak) * height
}

function linePath(values: number[], peak: number, width: number) {
  return values.map((value, index) => `${index === 0 ? 'M' : 'L'}${mixTrendXAt(index, values.length, width).toFixed(1)} ${yAt(value, peak).toFixed(1)}`).join(' ')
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

function pointerViewX(event: { clientX: number; currentTarget: SVGSVGElement }, viewW: number) {
  const svg = event.currentTarget
  const ctm = svg.getScreenCTM()
  if (ctm) {
    try {
      return new DOMPoint(event.clientX, 0).matrixTransform(ctm.inverse()).x
    } catch {
      // fall through to the box mapping used when the SVG matrix is unavailable
    }
  }
  const bounds = svg.getBoundingClientRect()
  return mixTrendClientToViewX(event.clientX, bounds.left, bounds.width, viewW)
}

export function MixTrend({
  title,
  points,
  series,
  toDate,
  grain = 'day',
  focusKey = null,
  onToggleFocus,
}: {
  title: string
  points: MixTrendPoint[]
  series: MixTrendSeries[]
  toDate: string
  grain?: OverviewDailyGrain
  focusKey?: string | null
  onToggleFocus?: (key: string) => void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(0)
  const [selected, setSelected] = useState(() => Math.max(0, points.length - 1))
  const viewW = width > 0 ? width : DEFAULT_W
  const ready = width > 0
  const index = Math.min(selected, Math.max(0, points.length - 1))
  const current = points[index]
  const visible = focusKey && series.some((item) => item.key === focusKey)
    ? series.filter((item) => item.key === focusKey)
    : series
  const showValues = mixTrendShowDayValues(visible.length)
  const peak = Math.max(1, ...points.flatMap((point) => visible.map((item) => point.values[item.key] ?? 0)))
  const yTicks = trendYTicks(peak)
  const xOf = (at: number) => mixTrendXAt(at, points.length, viewW)
  const pick = (event: { clientX: number; currentTarget: SVGSVGElement }) => {
    const viewX = pointerViewX(event, viewW)
    if (!mixTrendPointerInView(viewX, viewW)) return
    setSelected(mixTrendNearestIndex(viewX, points.length, viewW))
  }

  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const apply = () => {
      const next = svg.getBoundingClientRect().width
      if (next > 0) setWidth(next)
    }
    apply()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(apply)
    observer.observe(svg)
    return () => observer.disconnect()
  }, [])

  if (points.length === 0 || series.length === 0) return null

  return <div>
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-[#607078]">
      {series.map((item) => {
        const other = item.key === MIX_OTHER_NAME
        const isolated = focusKey === item.key
        const dimmed = Boolean(focusKey) && !isolated
        return <button
          key={item.key}
          type="button"
          data-mix-series={item.key}
          aria-pressed={other ? undefined : isolated}
          aria-haspopup={other ? 'dialog' : undefined}
          title={other ? `查看全部${title}` : isolated ? '再点显示全部趋势' : `只看${item.label}趋势`}
          onClick={() => onToggleFocus?.(item.key)}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-1 py-0.5 ${isolated ? 'bg-[#eef8f5] text-[#087f68]' : 'hover:bg-[#f7fafa]'} ${dimmed ? 'opacity-45' : ''}`}
        >
          <i className="size-2 shrink-0 rounded-full" style={{ background: item.color }} />
          {item.label}
        </button>
      })}
    </div>
    <svg
      ref={svgRef}
      viewBox={ready ? `0 0 ${viewW} ${MIX_TREND_VIEW_H}` : undefined}
      height={MIX_TREND_VIEW_H}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${title}${grain === 'month' ? '每月' : '每天'}数量`}
      data-selected-date={current?.date}
      className="mt-1 w-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]"
      tabIndex={0}
      onMouseMove={ready ? pick : undefined}
      onClick={ready ? pick : undefined}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') setSelected((value) => Math.max(0, Math.min(value, points.length - 1) - 1))
        if (event.key === 'ArrowRight') setSelected((value) => Math.min(points.length - 1, value + 1))
      }}
    >
      {ready ? <>
        {yTicks.map((tick) => <g key={tick}>
          <line x1={MIX_TREND_PAD_L} x2={viewW - MIX_TREND_PAD_R} y1={yAt(tick, peak)} y2={yAt(tick, peak)} stroke="#e4ecec" />
          <text x={MIX_TREND_PAD_L - 8} y={yAt(tick, peak) + 3} textAnchor="end" fill="#607078" fontSize="11">{tick}</text>
        </g>)}
        {current ? <line x1={xOf(index)} x2={xOf(index)} y1={MIX_TREND_PAD_T} y2={yAt(0, peak)} stroke="#d5e3df" strokeDasharray="3 3" /> : null}
        {visible.map((item) => <path key={item.key} data-series={item.key} d={linePath(points.map((point) => point.values[item.key] ?? 0), peak, viewW)} fill="none" stroke={item.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
        {showValues ? visible.flatMap((item) => points.map((point, pointIndex) => <text
          key={`${item.key}:${point.date}`}
          data-mix-day-value={point.date}
          x={xOf(pointIndex)}
          y={yAt(point.values[item.key] ?? 0, peak) - 8}
          textAnchor="middle"
          fill={item.color}
          fontSize="11"
          fontWeight="600"
          paintOrder="stroke"
          stroke="#fff"
          strokeWidth="3"
        >{point.values[item.key] ?? 0}</text>)) : null}
        {current ? visible.map((item) => <circle key={item.key} cx={xOf(index)} cy={yAt(current.values[item.key] ?? 0, peak)} r="3.5" fill={item.color} />) : null}
        {labelIndexes(points.length).map((labelIndex) => <text key={points[labelIndex]?.date ?? labelIndex} x={xOf(labelIndex)} y={MIX_TREND_VIEW_H - 6} textAnchor="middle" fill="#607078" fontSize="11">{points[labelIndex] ? pointLabel(points[labelIndex].date, toDate, grain) : ''}</text>)}
      </> : null}
    </svg>
  </div>
}
