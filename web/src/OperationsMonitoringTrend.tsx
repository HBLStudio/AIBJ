import { useId } from 'react'
import type { MonitorHistoryPoint } from '../../shared/system-monitoring'
import { monitoringNumber, monitoringTrendSegments, type TrendKey } from './OperationsMonitoringModel'

export function OperationsMonitoringTrend({ title, points, metric, generatedAt, unit }: {
  title: string; points: MonitorHistoryPoint[]; metric: TrendKey; generatedAt: string; unit: string
}) {
  const id = useId()
  const { segments, count, max } = monitoringTrendSegments(points, metric, Date.parse(generatedAt))
  return <figure data-monitor-trend className="min-w-0 rounded-lg border border-[#dce5e6] bg-white p-4">
    <figcaption className="flex items-center justify-between gap-2 text-sm font-semibold text-[#40525b]">
      <span>{title}</span><span className="text-xs font-normal text-[#607078]">{count} 个有效采样</span>
    </figcaption>
    {count === 0 ? <p className="flex h-28 items-center justify-center text-sm text-[#607078]">尚无采样</p> : <>
      <svg className="mt-3 h-24 w-full overflow-visible" viewBox="0 0 400 84" role="img" aria-labelledby={`${id}-title ${id}-desc`} preserveAspectRatio="none">
        <title id={`${id}-title`}>{title}趋势</title>
        <desc id={`${id}-desc`}>最近15分钟内实际取得的{count}个采样，纵轴上限{monitoringNumber(max, unit)}。缺失或超过30秒的采样间隔断开；单个采样显示圆点。</desc>
        {[8, 42, 76].map(y => <line key={y} x1="4" x2="396" y1={y} y2={y} stroke="#edf1f2" strokeDasharray="3 3" />)}
        {segments.map((segment, index) => <g key={index}>
          {segment.length > 1 && <polyline points={segment.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#087f68" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
          {segment.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2" fill="#087f68" />)}
        </g>)}
      </svg>
      <div className="mt-1 flex justify-between text-xs text-[#607078]"><span>15分钟前</span><span>本次采样</span></div>
    </>}
  </figure>
}
