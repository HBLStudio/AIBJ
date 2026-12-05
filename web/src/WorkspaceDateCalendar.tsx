import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState, type RefObject } from 'react'
import { workspaceDateKey } from './workspaceDatePresets'
import { WorkspaceFilterPopover } from './WorkspaceFilterPopover'

function dateFromKey(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1, day!))
}

function utcDateKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

export function WorkspaceDateCalendar({
  anchorRef,
  value,
  onSelect,
  onToday,
  onClear,
  onClose,
}: {
  anchorRef: RefObject<HTMLElement | null>
  value: string
  onSelect: (date: string) => void
  onToday: () => void
  onClear: () => void
  onClose: () => void
}) {
  const today = workspaceDateKey(new Date())
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const initial = dateFromKey(value || today)
    return new Date(Date.UTC(initial.getUTCFullYear(), initial.getUTCMonth(), 1))
  })
  const monthStart = new Date(Date.UTC(visibleMonth.getUTCFullYear(), visibleMonth.getUTCMonth(), 1))
  const firstVisible = new Date(monthStart)
  firstVisible.setUTCDate(firstVisible.getUTCDate() - firstVisible.getUTCDay())
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(firstVisible)
    date.setUTCDate(firstVisible.getUTCDate() + index)
    return date
  })
  const title = `${visibleMonth.getUTCFullYear()}年${visibleMonth.getUTCMonth() + 1}月`
  const moveMonth = (offset: number) => setVisibleMonth((current) => new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + offset, 1)))

  return <WorkspaceFilterPopover anchorRef={anchorRef} label="选择日期" role="dialog" width={280} maxHeight={370} onClose={onClose} className="p-2">
    <header className="flex h-8 shrink-0 items-center justify-between px-1">
      <strong data-calendar-month className="text-[13px] font-semibold text-[#2a3c45]">{title}</strong>
      <div className="flex items-center gap-1">
        <button type="button" aria-label="上个月" title="上个月" onClick={() => moveMonth(-1)} className="grid size-7 place-items-center rounded text-[#66757a] hover:bg-[#f0f5f3]"><ChevronLeft size={15} aria-hidden="true" /></button>
        <button type="button" aria-label="下个月" title="下个月" onClick={() => moveMonth(1)} className="grid size-7 place-items-center rounded text-[#66757a] hover:bg-[#f0f5f3]"><ChevronRight size={15} aria-hidden="true" /></button>
      </div>
    </header>
    <div className="grid grid-cols-7 text-center text-[11px] text-[#849197]" aria-hidden="true">
      {['日', '一', '二', '三', '四', '五', '六'].map((day) => <span key={day} className="grid h-7 place-items-center">{day}</span>)}
    </div>
    <div className="grid grid-cols-7 text-center">
      {days.map((date) => {
        const dateKey = utcDateKey(date)
        const sameMonth = date.getUTCMonth() === visibleMonth.getUTCMonth()
        const selected = dateKey === value
        return <button key={dateKey} type="button" data-calendar-day aria-label={`${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`} aria-pressed={selected} aria-current={dateKey === today ? 'date' : undefined} onClick={() => onSelect(dateKey)} className={`mx-auto grid size-8 place-items-center rounded-full text-[12px] transition-colors ${selected ? 'bg-brand font-semibold text-white' : dateKey === today ? 'ring-1 ring-brand text-brand font-medium' : sameMonth ? 'text-text hover:bg-brand-surface' : 'text-subtle hover:bg-surface-muted'}`}>
          {date.getUTCDate()}
        </button>
      })}
    </div>
    <footer className="mt-1 flex h-8 shrink-0 items-center justify-between border-t border-border px-1 pt-1 text-[12px]">
      <button type="button" onClick={onClear} className="rounded px-1.5 py-1 text-muted transition-colors hover:bg-surface-muted hover:text-ink">清除</button>
      <button type="button" onClick={onToday} className="rounded px-1.5 py-1 font-medium text-brand transition-colors hover:bg-brand-surface">今天</button>
    </footer>
  </WorkspaceFilterPopover>
}
