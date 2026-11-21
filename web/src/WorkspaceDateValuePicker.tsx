import { CalendarDays, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { WorkspaceColumnFilter } from './workspaceListModel'
import type { WorkspaceFilterOperator } from './workspaceFilterSort'
import { WorkspaceFilterPopover } from './WorkspaceFilterPopover'
import { WorkspaceDateCalendar } from './WorkspaceDateCalendar'
import {
  resolveWorkspaceDatePreset,
  workspaceDateKey,
  workspaceDatePresetOptions,
  type WorkspaceDatePreset,
} from './workspaceDatePresets'

function displayDate(value: string, compact: boolean) {
  if (!value) return 'yyyy/mm/dd'
  return compact ? value.slice(5).replace('-', '/') : value.replaceAll('-', '/')
}

export function WorkspaceDateValuePicker({
  field,
  operator,
  values,
  onOperatorChange,
  onFilter,
}: {
  field: string
  operator: WorkspaceFilterOperator
  values: string[]
  onOperatorChange: (operator: WorkspaceFilterOperator) => void
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
}) {
  const startRef = useRef<HTMLButtonElement>(null)
  const endRef = useRef<HTMLButtonElement>(null)
  const presetRef = useRef<HTMLButtonElement>(null)
  const [activeIndex, setActiveIndex] = useState<0 | 1>(0)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [pendingValues, setPendingValues] = useState<[string, string]>([values[0] ?? '', values[1] ?? ''])
  const between = operator === 'between'
  const startValue = values[0] ?? ''
  const endValue = values[1] ?? ''
  const anchorRef = between && activeIndex === 1 ? endRef : startRef

  useEffect(() => {
    setPendingValues((current) => current[0] === startValue && current[1] === endValue ? current : [startValue, endValue])
  }, [field, operator, startValue, endValue])

  const openCalendar = (index: 0 | 1) => {
    setActiveIndex(index)
    setPendingValues([values[0] ?? '', values[1] ?? ''])
    setCalendarOpen(true)
  }

  const commitDate = (date: string) => {
    if (!between) {
      onFilter({ values: [date], operator: operator as Exclude<WorkspaceFilterOperator, 'empty' | 'not_empty'> })
      setCalendarOpen(false)
      return
    }
    const next = [...pendingValues] as [string, string]
    next[activeIndex] = date
    setPendingValues(next)
    if (!next[0] || !next[1]) {
      setActiveIndex(next[0] ? 1 : 0)
      return
    }
    const [start, end] = next[0] <= next[1] ? next : [next[1], next[0]]
    setPendingValues([start, end])
    onFilter({ values: [start, end], operator: 'between' })
    setCalendarOpen(false)
  }

  const commitToday = () => {
    const today = workspaceDateKey(new Date())
    onFilter(between ? { values: [today, today], operator: 'between' } : {
      values: [today], operator: operator as Exclude<WorkspaceFilterOperator, 'empty' | 'not_empty'>,
    })
    setCalendarOpen(false)
  }

  const clear = () => {
    onFilter({ values: [] })
    setCalendarOpen(false)
  }

  const selectPreset = (preset: WorkspaceDatePreset) => {
    setPresetsOpen(false)
    if (preset === 'custom') {
      onOperatorChange('equals')
      openCalendar(0)
      return
    }
    const next = resolveWorkspaceDatePreset(preset)
    onOperatorChange(next.operator)
    onFilter(next)
    setPendingValues([next.values[0] ?? '', next.values[1] ?? ''])
    setActiveIndex(0)
  }

  const dateButton = (index: 0 | 1) => {
    const value = values[index] ?? ''
    const label = between ? index === 0 ? '选择开始日期' : '选择结束日期' : '选择日期'
    const ref = index === 0 ? startRef : endRef
    return <button key={label} ref={ref} type="button" aria-label={label} title={value || '选择日期'} data-date-value={value} onClick={() => openCalendar(index)} className="flex h-8 min-w-0 flex-1 items-center justify-between gap-1 rounded-md border border-[#dce5e6] bg-white px-1.5 text-[11px] text-[#2a3c45] outline-none hover:border-[#9acabc] focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]">
      <span className={value ? 'truncate' : 'truncate text-[#8a989d]'}>{displayDate(value, between)}</span><CalendarDays size={13} className="shrink-0 text-[#71828a]" aria-hidden="true" />
    </button>
  }

  return <div className="flex min-w-0 items-center gap-1">
    {dateButton(0)}
    {between && <><span className="shrink-0 text-[11px] text-[#8a989d]">至</span>{dateButton(1)}</>}
    <button ref={presetRef} type="button" aria-haspopup="listbox" aria-expanded={presetsOpen} aria-label="快捷日期" title={between ? '选择快捷日期' : undefined} onClick={() => setPresetsOpen((open) => !open)} className={`flex h-8 shrink-0 items-center gap-0.5 rounded-md border bg-white px-1.5 text-[11px] text-[#40525b] ${presetsOpen ? 'border-[#42aa93] ring-2 ring-[#d9f3eb]' : 'border-[#dce5e6] hover:border-[#9acabc]'}`}>
      {between ? <CalendarDays size={14} aria-hidden="true" /> : <>具体日期<ChevronDown size={12} className={`text-[#8aa19a] transition-transform ${presetsOpen ? 'rotate-180' : ''}`} aria-hidden="true" /></>}
    </button>
    {presetsOpen && <WorkspaceFilterPopover anchorRef={presetRef} label="快捷日期" width={178} maxHeight={410} onClose={() => setPresetsOpen(false)} className="p-1">
      <div data-date-presets-list className="min-h-0 overflow-y-auto overscroll-contain">
        {workspaceDatePresetOptions.map((preset) => <button key={preset.value} type="button" role="option" aria-selected={preset.value === 'custom'} onClick={() => selectPreset(preset.value)} className={`flex h-8 w-full items-center justify-between rounded px-2 text-left text-[13px] ${preset.value === 'custom' ? 'bg-[#edf6ff] text-[#2467c6]' : 'text-[#35454c] hover:bg-[#f2f7f5]'}`}>
          <span>{preset.label}</span>{preset.value === 'custom' && <span aria-hidden="true" className="text-[11px]">✓</span>}
        </button>)}
      </div>
    </WorkspaceFilterPopover>}
    {calendarOpen && <WorkspaceDateCalendar anchorRef={anchorRef} value={pendingValues[activeIndex] || values[activeIndex] || ''} onSelect={commitDate} onToday={commitToday} onClear={clear} onClose={() => setCalendarOpen(false)} />}
  </div>
}
