import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'
import { createPortal } from 'react-dom'
import { popupMenuPosition } from './popupMenuPosition'

type DateFieldProps = {
  label: string
  value: string
  onChange: (value: string) => void
}

const weekdayLabels = ['一', '二', '三', '四', '五', '六', '日']

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function parseDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null
}

function toDateValue(date: Date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

function monthDate(value: string) {
  const parsed = parseDate(value)
  if (parsed) return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), 1))
  const today = new Date()
  return new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1))
}

function shiftMonth(date: Date, amount: number) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1))
}

function calendarDays(month: Date) {
  const first = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1))
  const offset = (first.getUTCDay() + 6) % 7
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - offset + 1
    return new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), day, 12))
  }).map((date) => ({ date, currentMonth: date.getUTCFullYear() === month.getUTCFullYear() && date.getUTCMonth() === month.getUTCMonth() }))
}

export function DateField({ label, value, onChange }: DateFieldProps) {
  const [open, setOpen] = useState(false)
  const [viewMonth, setViewMonth] = useState(() => monthDate(value))
  const [popupStyle, setPopupStyle] = useState<CSSProperties>({})
  const wrapperRef = useRef<HTMLDivElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const closeCalendar = useCallback(() => {
    setOpen(false)
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [])
  useEffect(() => {
    if (open) setViewMonth(monthDate(value))
  }, [open, value])

  useLayoutEffect(() => {
    if (!open || !wrapperRef.current) return
    const updatePosition = () => {
      const rect = wrapperRef.current?.getBoundingClientRect()
      if (!rect) return
      const popupWidth = 280
      const position = popupMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, { menuWidth: popupWidth, preferredHeight: 330, gap: 6, margin: 12 })
      setPopupStyle({
        position: 'fixed',
        left: position.left,
        width: popupWidth,
        maxHeight: position.maxHeight,
        overflow: 'auto',
        zIndex: 80,
        ...(position.placement === 'below' ? { top: position.top } : { bottom: position.bottom }),
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, viewMonth])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!wrapperRef.current?.contains(target) && !popupRef.current?.contains(target)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeCalendar()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [closeCalendar, open])

  const days = calendarDays(viewMonth)
  const todayValue = toDateValue(new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())))

  return <div ref={wrapperRef} className="relative min-w-0">
    <label className="mb-1.5 block text-xs font-medium text-[#52645c]">{label}</label>
    <div className="flex h-10 min-w-0 overflow-hidden rounded-md border border-[#dce5e6] bg-white transition focus-within:border-[#79b8a7] focus-within:ring-2 focus-within:ring-[#d9f1e8]">
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        value={value}
        placeholder="YYYY-MM-DD"
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setOpen(true)}
        className="min-w-0 flex-1 bg-transparent px-3 text-sm text-[#2a3c45] outline-none placeholder:text-[#9aa7ac]"
      />
      <button type="button" aria-label={`选择${label}`} title={`选择${label}`} onClick={() => setOpen((current) => !current)} className="grid w-10 shrink-0 place-items-center border-l border-[#edf1f2] text-[#607078] hover:bg-[#f4f8f6] hover:text-[#087f68]"><Calendar size={16} /></button>
    </div>
    {open && createPortal(<div ref={popupRef} style={popupStyle} className="rounded-lg border border-[#dce5e6] bg-white p-3 shadow-2xl" role="dialog" aria-label={`${label}日期选择`}>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="上个月" title="上个月" onClick={() => setViewMonth((current) => shiftMonth(current, -1))} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#eef8f5] hover:text-[#087f68]"><ChevronLeft size={17} /></button>
        <strong className="text-sm font-semibold text-[#2a3c45]">{viewMonth.getUTCFullYear()}年{viewMonth.getUTCMonth() + 1}月</strong>
        <button type="button" aria-label="下个月" title="下个月" onClick={() => setViewMonth((current) => shiftMonth(current, 1))} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#eef8f5] hover:text-[#087f68]"><ChevronRight size={17} /></button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] font-medium text-[#8a979d]">{weekdayLabels.map((day) => <span key={day} className="py-1">{day}</span>)}</div>
      <div className="grid grid-cols-7 gap-0.5" role="grid">
        {days.map(({ date, currentMonth }) => {
          const dateValue = toDateValue(date)
          const isSelected = dateValue === value
          const isToday = dateValue === todayValue
          return <button key={dateValue} type="button" role="gridcell" aria-label={dateValue} aria-selected={isSelected} onClick={() => { onChange(dateValue); closeCalendar() }} className={`h-8 rounded-md text-xs transition ${currentMonth ? 'text-[#40525b]' : 'text-[#c2cbce]'} ${isSelected ? 'bg-[#087f68] font-semibold text-white hover:bg-[#066b58]' : 'hover:bg-[#eef8f5] hover:text-[#087f68]'} ${isToday && !isSelected ? 'ring-1 ring-inset ring-[#79b8a7]' : ''}`}>{date.getUTCDate()}</button>
        })}
      </div>
      <div className="mt-2 flex items-center justify-between border-t border-[#edf1f2] pt-2 text-xs">
        <button type="button" onClick={() => { onChange(''); closeCalendar() }} className="rounded px-1.5 py-1 text-[#607078] hover:bg-[#f4f7f6] hover:text-[#a94a36]">清除</button>
        <button type="button" onClick={() => { onChange(todayValue); setViewMonth(monthDate(todayValue)); closeCalendar() }} className="rounded px-1.5 py-1 text-[#087f68] hover:bg-[#eef8f5]">今天</button>
      </div>
    </div>, document.body)}
  </div>
}
