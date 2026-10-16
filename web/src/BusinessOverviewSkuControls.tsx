import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  clampSkuDate,
  skuPageRangeLabel,
  skuRangeLabel,
  type SkuDateRange,
} from './businessOverviewModel'
import { popupMenuPosition } from './popupMenuPosition'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const MENU_WIDTH = 280

function dateValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function dateFromValue(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year!, month! - 1, day!)
  return dateValue(date) === value ? date : null
}

function monthDays(month: Date) {
  const start = new Date(month.getFullYear(), month.getMonth(), 1)
  const leading = (start.getDay() + 6) % 7
  return Array.from({ length: 42 }, (_, index) => new Date(month.getFullYear(), month.getMonth(), index - leading + 1))
}

function SkuDateRangePicker({
  value,
  min,
  max,
  today,
  onChange,
}: {
  value: SkuDateRange
  min: string
  max: string
  today: string
  onChange: (value: SkuDateRange) => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const initial = dateFromValue(value.end) ?? dateFromValue(value.start) ?? dateFromValue(max) ?? new Date()
  const [month, setMonth] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1))
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({})
  const days = useMemo(() => monthDays(month), [month])
  const minMonth = dateFromValue(min)
  const maxMonth = dateFromValue(max)
  const canPrev = !minMonth || month > new Date(minMonth.getFullYear(), minMonth.getMonth(), 1)
  const canNext = !maxMonth || month < new Date(maxMonth.getFullYear(), maxMonth.getMonth(), 1)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', escape)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open || !rootRef.current) return
    const update = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect) return
      const position = popupMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, { menuWidth: MENU_WIDTH, preferredHeight: 360, gap: 6 })
      setMenuStyle({
        position: 'fixed',
        left: position.left,
        width: MENU_WIDTH,
        maxHeight: position.maxHeight,
        zIndex: 80,
        ...(position.placement === 'below' ? { top: position.top } : { bottom: position.bottom }),
      })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, month])

  const pick = (next: string) => {
    const day = clampSkuDate(next, min, max)
    if (day !== next) return
    if (value.start && value.end && value.start !== value.end) {
      onChange({ start: day, end: day })
      return
    }
    if (!value.start || day < value.start) {
      onChange({ start: day, end: value.end && value.end >= day ? value.end : day })
      return
    }
    onChange({ start: value.start, end: day })
    setOpen(false)
  }

  const menu = open ? createPortal(<div ref={menuRef} role="dialog" aria-label="选择时间跨度" style={menuStyle} className="overflow-auto rounded-md border border-[#cfdedd] bg-white p-3 shadow-lg shadow-[#17352b]/15">
    <div className="mb-3 flex items-center justify-between">
      <button type="button" aria-label="上个月" disabled={!canPrev} onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))} className="grid size-7 place-items-center rounded text-[#607078] hover:bg-[#eef8f5] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={16} /></button>
      <span className="text-sm font-semibold text-[#2a3c45]">{month.getFullYear()}年{month.getMonth() + 1}月</span>
      <button type="button" aria-label="下个月" disabled={!canNext} onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))} className="grid size-7 place-items-center rounded text-[#607078] hover:bg-[#eef8f5] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={16} /></button>
    </div>
    <div className="grid grid-cols-7 gap-y-1 text-center text-[11px]">
      {WEEKDAYS.map((day) => <span key={day} className="h-6 leading-6 text-[#809097]">{day}</span>)}
      {days.map((date) => {
        const day = dateValue(date)
        const inMonth = date.getMonth() === month.getMonth()
        const disabled = Boolean(min && day < min) || Boolean(max && day > max)
        const selected = day === value.start || day === value.end
        const inRange = Boolean(value.start && value.end && day > value.start && day < value.end)
        return <button key={`${day}:${date.getMonth()}`} type="button" disabled={disabled} aria-label={`选择 ${day}`} onClick={() => pick(day)} className={`mx-auto grid size-7 place-items-center rounded text-xs transition ${disabled ? 'cursor-not-allowed text-[#d3dbde]' : selected ? 'bg-[#087f68] font-semibold text-white' : inRange ? 'bg-[#e7f6f0] text-[#087f68]' : inMonth ? 'text-[#40525b] hover:bg-[#eef8f5] hover:text-[#087f68]' : 'text-[#b1bdc0] hover:bg-[#f5f8f8]'}`}>{date.getDate()}</button>
      })}
    </div>
  </div>, document.body) : null

  return <div ref={rootRef} className="relative">
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label="时间跨度"
      onClick={() => setOpen((current) => !current)}
      className={`inline-flex h-8 max-w-[16rem] items-center gap-1.5 rounded-md border px-2 text-left text-xs ${open ? 'border-[#6fb9aa] bg-[#f4fcf8] ring-2 ring-[#d9f3eb]' : 'border-[#dce5e6] bg-white text-[#52645c] hover:border-[#8fbcb0]'}`}
    >
      <CalendarDays size={14} className="shrink-0 text-[#6d9389]" />
      <span className="min-w-0 truncate tabular-nums">{skuRangeLabel(value.start, value.end, today)}</span>
    </button>
    {menu}
  </div>
}

function SkuDayPager({
  page,
  pageCount,
  pageDays,
  today,
  onPageChange,
}: {
  page: number
  pageCount: number
  pageDays: string[]
  today: string
  onPageChange: (page: number) => void
}) {
  const current = Math.min(Math.max(1, page), pageCount)
  const pageLabel = skuPageRangeLabel(pageDays, today)
  return <div className="flex items-center gap-1">
    <button type="button" aria-label="更近" disabled={current === 1} onClick={() => onPageChange(current - 1)} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#61727b] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={16} /></button>
    {pageLabel ? <span className="min-w-[4.5rem] px-1 text-center text-xs tabular-nums text-[#52645c]" aria-label="当前页日期">{pageLabel}</span> : null}
    <button type="button" aria-label="更早" disabled={current === pageCount} onClick={() => onPageChange(current + 1)} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#61727b] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={16} /></button>
  </div>
}

export function SkuBoardControls({
  range,
  min,
  max,
  today,
  page,
  pageCount,
  pageDays,
  onRangeChange,
  onPageChange,
}: {
  range: SkuDateRange
  min: string
  max: string
  today: string
  page: number
  pageCount: number
  pageDays: string[]
  onRangeChange: (value: SkuDateRange) => void
  onPageChange: (page: number) => void
}) {
  return <div className="flex flex-wrap items-center justify-end gap-3">
    <SkuDayPager page={page} pageCount={pageCount} pageDays={pageDays} today={today} onPageChange={onPageChange} />
    <SkuDateRangePicker value={range} min={min} max={max} today={today} onChange={onRangeChange} />
  </div>
}
