import { useState } from 'react'
import { formatMixPercent, type MixSlice } from './overviewMixChart'

const CX = 90
const CY = 90
const R_OUTER = 78
const R_INNER = 48

function polar(radius: number, angle: number) {
  return [CX + radius * Math.cos(angle), CY + radius * Math.sin(angle)] as const
}

function donutPath(start: number, end: number) {
  const sweep = end - start
  if (sweep <= 0) return ''
  if (sweep >= Math.PI * 2 - 1e-6) {
    return `M ${CX} ${CY - R_OUTER} A ${R_OUTER} ${R_OUTER} 0 1 1 ${CX} ${CY + R_OUTER} A ${R_OUTER} ${R_OUTER} 0 1 1 ${CX} ${CY - R_OUTER} M ${CX} ${CY - R_INNER} A ${R_INNER} ${R_INNER} 0 1 0 ${CX} ${CY + R_INNER} A ${R_INNER} ${R_INNER} 0 1 0 ${CX} ${CY - R_INNER}`
  }
  const large = sweep > Math.PI ? 1 : 0
  const [x1, y1] = polar(R_OUTER, start)
  const [x2, y2] = polar(R_OUTER, end)
  const [x3, y3] = polar(R_INNER, end)
  const [x4, y4] = polar(R_INNER, start)
  return `M ${x1} ${y1} A ${R_OUTER} ${R_OUTER} 0 ${large} 1 ${x2} ${y2} L ${x3} ${y3} A ${R_INNER} ${R_INNER} 0 ${large} 0 ${x4} ${y4} Z`
}

function sliceAngles(slices: MixSlice[]) {
  let angle = -Math.PI / 2
  return slices.map((slice) => {
    const start = angle
    angle += (Math.max(0, slice.percent) / 100) * Math.PI * 2
    return { start, end: angle }
  })
}

export function MixPie({
  title,
  slices,
  focusKey = null,
  onToggleFocus,
}: {
  title: string
  slices: MixSlice[]
  focusKey?: string | null
  onToggleFocus?: (key: string) => void
}) {
  const [selected, setSelected] = useState(0)
  const index = Math.min(Math.max(0, selected), Math.max(0, slices.length - 1))
  const current = slices[index]
  const total = slices.reduce((sum, slice) => sum + slice.total, 0)
  const angles = sliceAngles(slices)
  const move = (delta: number) => {
    if (slices.length === 0) return
    setSelected((value) => (value + delta + slices.length) % slices.length)
  }
  const pick = (sliceIndex: number, key: string) => {
    setSelected(sliceIndex)
    onToggleFocus?.(key)
  }

  if (slices.length === 0 || total <= 0) return null

  return <div className="flex flex-wrap items-center gap-4">
    <svg
      viewBox="0 0 180 180"
      role="img"
      aria-label={`${title}占比`}
      className="size-36 shrink-0 touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          event.preventDefault()
          move(-1)
        }
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          event.preventDefault()
          move(1)
        }
      }}
    >
      {slices.map((slice, sliceIndex) => {
        const arc = angles[sliceIndex]
        if (!arc) return null
        const active = sliceIndex === index
        const dimmed = Boolean(focusKey) && slice.key !== focusKey
        return <path
          key={slice.key}
          d={donutPath(arc.start, arc.end)}
          fill={slice.color}
          fillRule="evenodd"
          opacity={dimmed ? 0.28 : active ? 1 : 0.72}
          className="cursor-pointer"
          onMouseEnter={() => setSelected(sliceIndex)}
          onFocus={() => setSelected(sliceIndex)}
          onClick={() => pick(sliceIndex, slice.key)}
        />
      })}
      <text x={CX} y={CY + 6} textAnchor="middle" fill="#263c43" fontSize="20" fontWeight="600">{current ? formatMixPercent(current.percent) : ''}</text>
    </svg>
    <ul className="min-w-[11rem] flex-1 space-y-0.5">
      {slices.map((slice, sliceIndex) => <li key={slice.key}>
        <button
          type="button"
          data-mix-slice={slice.key}
          aria-pressed={slice.other ? undefined : focusKey === slice.key}
          aria-haspopup={slice.other ? 'dialog' : undefined}
          title={slice.other ? `查看全部${title}` : focusKey === slice.key ? '再点显示全部趋势' : `只看${slice.name}趋势`}
          onMouseEnter={() => setSelected(sliceIndex)}
          onFocus={() => setSelected(sliceIndex)}
          onClick={() => pick(sliceIndex, slice.key)}
          className={`grid w-full grid-cols-[0.7rem_minmax(0,1fr)_auto_3.25rem] items-baseline gap-x-2 rounded-md px-1 py-0.5 text-left text-xs ${focusKey === slice.key ? 'bg-[#eef8f5]' : sliceIndex === index ? 'bg-[#f3f8f6]' : 'hover:bg-[#f7fafa]'} ${focusKey && slice.key !== focusKey ? 'opacity-45' : ''}`}
        >
          <i className="mt-1 size-2.5 shrink-0 rounded-full" style={{ background: slice.color }} />
          <span data-mix-label className="text-[#40525b]" title={slice.name}>{slice.name}</span>
          <span className="tabular-nums text-[#607078]">{slice.total}</span>
          <span className="text-right tabular-nums text-[#607078]">{formatMixPercent(slice.percent)}</span>
        </button>
      </li>)}
    </ul>
  </div>
}
