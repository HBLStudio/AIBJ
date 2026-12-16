import { ArrowDown, ArrowUp, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, RotateCcw, Search, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { isReferenceAuditPersonField, isReferenceAuditTimeField, isReferenceImageField, isReferenceNumericField } from '../../shared/reference-field-types'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from './quoteImport'
import type { QuoteColumnId } from './QuoteListControls'
import { UiButton } from './UiButton'
import { displayWorkspaceSyncStatus } from './workspaceSyncStatus'

export type QuoteListColumnFilterField = QuoteColumnId | string
export type QuoteListColumnDateOperator = 'equals' | 'before' | 'after' | 'onOrBefore' | 'onOrAfter' | 'between'
export type QuoteListColumnNumberOperator = 'equals' | 'notEquals' | 'greaterThan' | 'greaterOrEqual' | 'lessThan' | 'lessOrEqual' | 'between'
export type QuoteListColumnTextOperator = 'equals' | 'notEquals' | 'contains' | 'notContains'
export type QuoteListColumnFilterType = 'select' | 'text' | 'date' | 'number' | 'image' | 'materialStyle' | 'dualSelect'
export type QuoteListColumnFilter = {
  field: QuoteListColumnFilterField
  values: string[]
  secondaryValues?: string[]
  empty?: 'empty' | 'not_empty'
  operator?: QuoteListColumnDateOperator | QuoteListColumnNumberOperator | QuoteListColumnTextOperator
}
export type QuoteListColumnFilterMeta = {
  field: QuoteListColumnFilterField
  type: QuoteListColumnFilterType
  options: string[]
  secondaryOptions?: string[]
}

export function mergeFilterOptions(preferred: readonly string[], extra: string[] = []) {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of [...preferred, ...extra]) {
    const value = item.trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

export function materialStyleFilterMeta(_fields: Array<{ field: string; options?: string[] }>): QuoteListColumnFilterMeta {
  return {
    field: 'materialStyle',
    type: 'materialStyle',
    options: [...MATERIAL_OPTIONS],
    secondaryOptions: [...STYLE_OPTIONS],
  }
}

type FilterMode = 'values' | 'empty' | 'not_empty'
type DateRange = { start: string; end: string }

const weekdays = ['一', '二', '三', '四', '五', '六', '日']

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

function initialDateRange(filter: QuoteListColumnFilter | undefined): DateRange {
  const value = filter?.values[0] ?? ''
  if (filter?.operator === 'between') return { start: value, end: filter.values[1] ?? '' }
  if (filter?.operator === 'onOrBefore' || filter?.operator === 'before') return { start: '', end: value }
  if (filter?.operator === 'onOrAfter' || filter?.operator === 'after') return { start: value, end: '' }
  return { start: value, end: value }
}

const numberOperators: Array<[QuoteListColumnNumberOperator, string]> = [
  ['equals', '等于'], ['notEquals', '不等于'], ['greaterThan', '大于'], ['greaterOrEqual', '大于等于'],
  ['lessThan', '小于'], ['lessOrEqual', '小于等于'], ['between', '介于'],
]
const numberOperatorLabels = Object.fromEntries(numberOperators) as Record<QuoteListColumnNumberOperator, string>
const dateOperatorLabels: Record<string, string> = {
  before: '早于', after: '晚于', onOrBefore: '截至', onOrAfter: '从', equals: '',
}

export function columnFilterValueLabel(filter: { values: string[]; empty?: 'empty' | 'not_empty'; operator?: string; secondaryValues?: string[] }, type?: QuoteListColumnFilterType | string) {
  if (filter.empty === 'empty') return '为空'
  if (filter.empty === 'not_empty') return '不为空'
  if (type === 'materialStyle' || type === 'dualSelect') {
    const parts = [filter.values.join('、'), (filter.secondaryValues ?? []).join('、')].filter(Boolean)
    return parts.join(' · ')
  }
  if (type === 'number' || (filter.operator && filter.operator in numberOperatorLabels)) {
    if (filter.operator === 'between') return `${filter.values[0] ?? ''} 至 ${filter.values[1] ?? ''}`
    return `${numberOperatorLabels[(filter.operator as QuoteListColumnNumberOperator) ?? 'equals'] ?? '等于'} ${filter.values[0] ?? ''}`.trim()
  }
  if (type === 'date' || (filter.operator && filter.operator in dateOperatorLabels)) {
    if (filter.operator === 'between') return `${filter.values[0] ?? ''} 至 ${filter.values[1] ?? ''}`
    if (filter.operator === 'onOrAfter') return `从 ${filter.values[0] ?? ''} 起`
    const prefix = dateOperatorLabels[filter.operator ?? ''] ?? ''
    return prefix ? `${prefix} ${filter.values[0] ?? ''}` : filter.values.join('、')
  }
  return filter.values.join('、')
}

function numberValue(value: string) {
  const parsed = Number(value)
  return value.trim() !== '' && Number.isFinite(parsed) ? parsed : null
}

function DateRangePicker({ value, onChange }: { value: DateRange; onChange: (value: DateRange) => void }) {
  const initialMonth = dateFromValue(value.start) ?? dateFromValue(value.end) ?? new Date()
  const [openField, setOpenField] = useState<'start' | 'end' | null>(null)
  const [month, setMonth] = useState(() => new Date(initialMonth.getFullYear(), initialMonth.getMonth(), 1))
  const days = useMemo(() => monthDays(month), [month])
  const selectDate = (next: string) => {
    if (openField === 'start') {
      onChange({ start: next, end: value.end && value.end < next ? '' : value.end })
      setOpenField('end')
      return
    }
    if (!value.start || next < value.start) {
      onChange({ start: next, end: '' })
      setOpenField('start')
      return
    }
    onChange({ start: value.start, end: next })
    setOpenField(null)
  }
  const setQuickRange = (start: string, end: string) => {
    onChange({ start, end })
    const nextMonth = dateFromValue(start) ?? new Date()
    setMonth(new Date(nextMonth.getFullYear(), nextMonth.getMonth(), 1))
    setOpenField(null)
  }
  const today = new Date()
  const todayValue = dateValue(today)
  const monthStart = dateValue(new Date(today.getFullYear(), today.getMonth(), 1))
  const sevenDaysAgo = dateValue(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6))

  return <div className="relative">
    <div className="grid grid-cols-2 gap-2">
      {(['start', 'end'] as const).map((field) => <button key={field} type="button" aria-label={field === 'start' ? '选择开始日期' : '选择结束日期'} aria-expanded={openField === field} onClick={() => setOpenField((current) => current === field ? null : field)} className={`flex h-10 min-w-0 items-center gap-2 rounded-md border px-2.5 text-left transition ${openField === field ? 'border-[#42aa93] bg-brand-surface ring-2 ring-brand-surface-hover' : 'border-border bg-white hover:border-brand-soft'}`}>
        <CalendarDays size={14} className="shrink-0 text-[#6d9389]" />
        <span className="min-w-0"><span className="block text-[10px] leading-3 text-subtle">{field === 'start' ? '开始日期' : '结束日期'}</span><span className={`block truncate text-xs leading-4 ${value[field] ? 'text-ink' : 'text-muted'}`}>{value[field] || '不限'}</span></span>
      </button>)}
    </div>
    {openField && <div className="relative z-10 mt-1.5 rounded-md border border-[#cfdedd] bg-white p-3 shadow-lg shadow-brand-ink/15" data-quote-date-picker>
      <div className="mb-3 flex items-center justify-between"><button type="button" aria-label="上个月" onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))} className="grid size-7 place-items-center rounded text-muted hover:bg-brand-surface hover:text-brand"><ChevronLeft size={16} /></button><span className="text-sm font-semibold text-ink">{month.getFullYear()}年{month.getMonth() + 1}月</span><button type="button" aria-label="下个月" onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))} className="grid size-7 place-items-center rounded text-muted hover:bg-brand-surface hover:text-brand"><ChevronRight size={16} /></button></div>
      <div className="grid grid-cols-7 gap-y-1 text-center text-[11px]">{weekdays.map((day) => <span key={day} className="h-6 leading-6 text-[#809097]">{day}</span>)}{days.map((date) => { const day = dateValue(date); const currentMonth = date.getMonth() === month.getMonth(); const selected = day === value.start || day === value.end; const inRange = value.start && value.end && day > value.start && day < value.end; return <button key={day} type="button" aria-label={`选择 ${day}`} onClick={() => selectDate(day)} className={`mx-auto grid size-7 place-items-center rounded text-xs transition ${selected ? 'bg-brand font-semibold text-white' : inRange ? 'bg-[#e7f6f0] text-brand' : currentMonth ? 'text-text hover:bg-brand-surface hover:text-brand' : 'text-[#b1bdc0] hover:bg-surface-muted'}`}>{date.getDate()}</button>})}</div>
      <div className="mt-3 flex items-center gap-1 border-t border-border-subtle pt-2"><button type="button" onClick={() => setQuickRange(todayValue, todayValue)} className="rounded px-2 py-1 text-xs text-brand hover:bg-brand-surface">今天</button><button type="button" onClick={() => setQuickRange(sevenDaysAgo, todayValue)} className="rounded px-2 py-1 text-xs text-brand hover:bg-brand-surface">近7天</button><button type="button" onClick={() => setQuickRange(monthStart, todayValue)} className="rounded px-2 py-1 text-xs text-brand hover:bg-brand-surface">本月</button><button type="button" onClick={() => { onChange({ start: '', end: '' }); setOpenField(null) }} className="ml-auto rounded px-2 py-1 text-xs text-muted hover:bg-surface-muted">清空</button></div>
    </div>}
  </div>
}

export function canFilterQuoteColumn(_column: QuoteColumnId): boolean {
  return _column !== 'cadImages'
}

export function resolveColumnFilterType(field: QuoteListColumnFilterField, meta?: QuoteListColumnFilterMeta): QuoteListColumnFilterType {
  if (field === 'materialStyle' || meta?.type === 'materialStyle' || meta?.type === 'dualSelect') return 'materialStyle'
  if (field === 'submittedAt' || field === 'reviewSubmittedAt' || field === 'approvedAt' || meta?.type === 'date' || isReferenceAuditTimeField(String(field))) return 'date'
  if (field === 'image' || meta?.type === 'image' || isReferenceImageField(String(field))) return 'image'
  if (meta?.type === 'number' || isReferenceNumericField(String(field))) return 'number'
  if (meta?.type === 'select' || isReferenceAuditPersonField(String(field))) return 'select'
  return 'text'
}

function FilterMultiSelect({
  label,
  values,
  options,
  onChange,
  placeholder,
  open,
  onToggle,
}: {
  label: string
  values: string[]
  options: string[]
  onChange: (values: string[]) => void
  placeholder: string
  open: boolean
  onToggle: () => void
}) {
  const [search, setSearch] = useState('')
  const visible = options.filter((option) => option.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const allVisibleSelected = visible.length > 0 && visible.every((option) => values.includes(option))
  const summary = values.length ? values.join('、') : placeholder

  return (
    <div className="relative">
      <p className="mb-1.5 text-xs font-medium text-muted">{label}</p>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={onToggle}
        className={`flex h-9 w-full items-center gap-2 rounded-md border px-2.5 text-left text-sm ${open ? 'border-brand-soft ring-2 ring-brand-surface-hover' : 'border-border hover:border-brand-soft'}`}
      >
        <span className={`min-w-0 flex-1 truncate ${values.length ? 'text-ink' : 'text-muted'}`}>{summary}</span>
        {values.length > 0 && <span className="shrink-0 rounded-full bg-brand-surface px-1.5 text-[11px] font-medium text-brand">{values.length}</span>}
        <ChevronDown size={14} className={`shrink-0 text-subtle transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1.5 rounded-md border border-border-subtle bg-white p-1 shadow-sm">
          <label className="mb-1 flex h-8 items-center gap-2 rounded border border-border px-2 text-subtle">
            <Search size={13} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`搜索${label}`} aria-label={`搜索${label}`} className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none" />
          </label>
          <div className="max-h-36 overflow-y-auto">
            <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs font-semibold text-text hover:bg-surface-muted">
              <input type="checkbox" checked={allVisibleSelected} onChange={(event) => onChange(event.target.checked ? [...new Set([...values, ...visible])] : values.filter((value) => !visible.includes(value)))} className="size-3.5 accent-brand" />
              {search.trim() ? '选择全部搜索结果' : '全选'}
            </label>
            {visible.map((option) => (
              <label key={option} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-text hover:bg-surface-muted">
                <input type="checkbox" checked={values.includes(option)} onChange={(event) => onChange(event.target.checked ? [...new Set([...values, option])] : values.filter((value) => value !== option))} className="size-3.5 accent-brand" />
                {option}
              </label>
            ))}
            {visible.length === 0 && <div className="px-2 py-3 text-center text-xs text-muted">没有匹配的候选值</div>}
          </div>
        </div>
      )}
    </div>
  )
}

export function QuoteListColumnFilterMenu({ field, meta, selectedFilter, sortField, style, onFilter, onSort, onClose, embedded = false, hideSort = false, hideCancel = false }: {
  field: QuoteListColumnFilterField
  meta: QuoteListColumnFilterMeta | undefined
  selectedFilter: QuoteListColumnFilter | undefined
  sortField: string
  style?: { left: number; top: number; maxHeight?: number }
  onFilter: (filter: { values: string[]; secondaryValues?: string[]; empty?: 'empty' | 'not_empty'; operator?: QuoteListColumnDateOperator | QuoteListColumnNumberOperator | QuoteListColumnTextOperator }) => void
  onSort: (direction: 'asc' | 'desc' | null) => void
  onClose: () => void
  embedded?: boolean
  hideSort?: boolean
  hideCancel?: boolean
}) {
  const selectedValues = selectedFilter?.values ?? []
  const type = resolveColumnFilterType(field, meta)
  const [textValue, setTextValue] = useState(selectedValues[0] ?? '')
  const [dateRange, setDateRange] = useState(() => initialDateRange(selectedFilter))
  const [numberOperator, setNumberOperator] = useState<QuoteListColumnNumberOperator>(() => numberOperators.some(([operator]) => operator === selectedFilter?.operator) ? selectedFilter!.operator as QuoteListColumnNumberOperator : 'equals')
  const [numberValueText, setNumberValueText] = useState(selectedValues[0] ?? '')
  const [numberEndText, setNumberEndText] = useState(selectedValues[1] ?? '')
  const [draftValues, setDraftValues] = useState(selectedValues)
  const [draftSecondary, setDraftSecondary] = useState(selectedFilter?.secondaryValues ?? [])
  const [openSelect, setOpenSelect] = useState<'material' | 'style' | null>(null)
  const [candidateSearch, setCandidateSearch] = useState('')
  const [mode, setMode] = useState<FilterMode>(selectedFilter?.empty ?? (type === 'image' ? 'empty' : 'values'))
  const options = meta?.options ?? []
  const optionLabel = (option: string) => field === 'syncStatus' ? displayWorkspaceSyncStatus(option) : option
  const visibleOptions = options.filter((option) => optionLabel(option).toLocaleLowerCase().includes(candidateSearch.trim().toLocaleLowerCase()))
  const allVisibleSelected = visibleOptions.length > 0 && visibleOptions.every((option) => draftValues.includes(option))
  const hasFilterValue = type === 'image' ? true : type === 'date' ? Boolean(dateRange.start || dateRange.end) : type === 'select' ? draftValues.length > 0 : type === 'materialStyle' ? draftValues.length > 0 || draftSecondary.length > 0 : type === 'number' ? numberValue(numberValueText) !== null && (numberOperator !== 'between' || numberValue(numberEndText) !== null) : Boolean(textValue.trim())
  const apply = () => {
    if (type === 'image' || mode !== 'values') {
      onFilter({ values: [], empty: type === 'image' ? (mode === 'not_empty' ? 'not_empty' : 'empty') : mode === 'values' ? undefined : mode })
    } else if (type === 'date') {
      const values = [dateRange.start, dateRange.end].filter(Boolean)
      onFilter({ values, ...(dateRange.start && dateRange.end ? { operator: 'between' } : dateRange.start ? { operator: 'onOrAfter' } : { operator: 'onOrBefore' }) })
    } else if (type === 'number') {
      const values = numberOperator === 'between' ? [numberValueText.trim(), numberEndText.trim()] : [numberValueText.trim()]
      onFilter({ values, operator: numberOperator })
    } else if (type === 'materialStyle') {
      onFilter({ values: draftValues, ...(draftSecondary.length ? { secondaryValues: draftSecondary } : {}) })
    } else {
      onFilter({ values: type === 'select' ? draftValues : textValue.trim() ? [textValue.trim()] : [] })
    }
    if (!embedded) onClose()
  }
  const valueLabel = type === 'date' ? '日期范围' : type === 'select' ? '候选值' : type === 'materialStyle' ? '按选项' : type === 'number' ? '按数值' : '包含文本'
  const emptyModeHint = type === 'materialStyle'
    ? (mode === 'empty' ? '将仅显示材质和款式都未填写的记录。' : '将仅显示已填写材质或款式的记录。')
    : `将仅显示此列${mode === 'empty' ? (type === 'image' ? '没有图片' : '没有填写内容') : (type === 'image' ? '已有图片' : '已填写内容')}的记录。`

  const body = <>
    {!embedded && <div className="flex shrink-0 items-center justify-between border-b border-border-subtle px-3 py-2.5"><span className="text-sm font-semibold text-ink">排序与筛选</span>{selectedFilter && <button type="button" onClick={() => { onFilter({ values: [] }); onClose() }} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-danger hover:bg-danger-surface"><X size={13} />清除</button>}</div>}
    <div className="min-h-0 flex-auto overflow-y-auto overflow-x-hidden p-3">
      {!hideSort && (
        <>
          <div className="grid grid-cols-2 gap-1 rounded-md bg-surface-muted p-1"><button type="button" aria-pressed={sortField === field} onClick={() => { onSort('asc'); onClose() }} className={`inline-flex h-8 items-center justify-center gap-1.5 rounded text-xs font-medium ${sortField === field ? 'bg-white text-brand shadow-sm' : 'text-muted hover:bg-white/75'}`}><ArrowUp size={14} />升序</button><button type="button" aria-pressed={sortField === field} onClick={() => { onSort('desc'); onClose() }} className={`inline-flex h-8 items-center justify-center gap-1.5 rounded text-xs font-medium ${sortField === field ? 'bg-white text-brand shadow-sm' : 'text-muted hover:bg-white/75'}`}><ArrowDown size={14} />降序</button></div>
          {sortField === field && <button type="button" onClick={() => { onSort(null); onClose() }} className="mt-1.5 inline-flex items-center gap-1 px-1.5 py-1 text-xs text-muted hover:text-danger"><RotateCcw size={13} />清除排序</button>}
        </>
      )}
      <div className="my-3 border-t border-border-subtle" />
      <p className="mb-1.5 text-xs font-medium text-muted">筛选方式</p>
      <div className={`${type === 'image' ? 'grid-cols-2' : 'grid-cols-3'} grid gap-1 rounded-md bg-surface-muted p-1`}>{(type === 'image' ? [['empty', '为空'], ['not_empty', '不为空']] as const : [['values', valueLabel], ['empty', '为空'], ['not_empty', '不为空']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`h-8 rounded px-1 text-xs font-medium transition ${mode === value ? 'bg-white text-brand shadow-sm' : 'text-muted hover:bg-white/75'}`}>{label}</button>)}</div>
      {type === 'image' || mode !== 'values' ? <p className="px-1 py-4 text-xs leading-5 text-muted">{emptyModeHint}</p> : type === 'date' ? <div className="pt-3"><DateRangePicker value={dateRange} onChange={setDateRange} /></div> : type === 'number' ? <div className="space-y-2 pt-3"><label className="block text-xs font-medium text-muted">比较方式<select value={numberOperator} onChange={(event) => setNumberOperator(event.target.value as QuoteListColumnNumberOperator)} className="mt-1.5 h-9 w-full rounded-md border border-border bg-white px-2.5 text-sm text-ink outline-none focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover">{numberOperators.map(([operator, label]) => <option key={operator} value={operator}>{label}</option>)}</select></label><label className="block text-xs font-medium text-muted">数值<input autoFocus={!embedded} type="number" step="any" value={numberValueText} onChange={(event) => setNumberValueText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && hasFilterValue) apply() }} placeholder="输入数值" className="mt-1.5 h-9 w-full rounded-md border border-border px-2.5 text-sm text-ink outline-none placeholder:text-muted focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover" /></label>{numberOperator === 'between' && <label className="block text-xs font-medium text-muted">至<input type="number" step="any" value={numberEndText} onChange={(event) => setNumberEndText(event.target.value)} placeholder="输入结束数值" className="mt-1.5 h-9 w-full rounded-md border border-border px-2.5 text-sm text-ink outline-none placeholder:text-muted focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover" /></label>}</div> : type === 'materialStyle' ? <div className="space-y-3 pt-3"><FilterMultiSelect label="材质" values={draftValues} options={options} placeholder="全部材质" open={openSelect === 'material'} onToggle={() => setOpenSelect((current) => current === 'material' ? null : 'material')} onChange={setDraftValues} /><FilterMultiSelect label="款式" values={draftSecondary} options={meta?.secondaryOptions ?? []} placeholder="全部款式" open={openSelect === 'style'} onToggle={() => setOpenSelect((current) => current === 'style' ? null : 'style')} onChange={setDraftSecondary} /></div> : type === 'select' ? (
        <div className="pt-3">
          <label className="flex h-9 items-center gap-2 rounded-md border border-border bg-white px-2.5 text-subtle focus-within:border-brand-soft focus-within:ring-2 focus-within:ring-brand-surface-hover">
            <Search size={14} /><input autoFocus={!embedded} value={candidateSearch} onChange={(event) => setCandidateSearch(event.target.value)} placeholder="搜索候选值" aria-label="搜索候选值" className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted" />
          </label>
          <div className="mt-2 max-h-44 overflow-y-auto rounded-md border border-border-subtle p-1">
            <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs font-semibold text-text hover:bg-surface-muted">
              <input type="checkbox" checked={allVisibleSelected} onChange={(event) => setDraftValues(event.target.checked ? [...new Set([...draftValues, ...visibleOptions])] : draftValues.filter((value) => !visibleOptions.includes(value)))} className="size-3.5 accent-brand" />{candidateSearch.trim() ? '选择全部搜索结果' : '全选'}
            </label>
            {visibleOptions.map((option) => <label key={option} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-text hover:bg-surface-muted">
              <input type="checkbox" checked={draftValues.includes(option)} onChange={(event) => setDraftValues(event.target.checked ? [...new Set([...draftValues, option])] : draftValues.filter((value) => value !== option))} className="size-3.5 accent-brand" />{optionLabel(option)}
            </label>)}
            {visibleOptions.length === 0 && <div className="px-2 py-4 text-center text-xs text-muted">没有匹配的候选值</div>}
          </div>
        </div>
      ) : <div className="pt-3"><label className="block text-xs font-medium text-muted">包含文本<input autoFocus={!embedded} value={textValue} onChange={(event) => setTextValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && textValue.trim()) apply() }} placeholder="输入要查找的内容" className="mt-1.5 h-9 w-full rounded-md border border-border px-2.5 text-sm text-ink outline-none placeholder:text-muted focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover" /></label></div>}
    </div>
    <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border-subtle bg-surface-muted px-3 py-2">{!hideCancel && <button type="button" onClick={onClose} className="h-8 rounded-md px-2.5 text-xs font-medium text-muted hover:bg-[#f1f5f4]">取消</button>}<UiButton type="button" disabled={type !== 'image' && mode === 'values' && !hasFilterValue} onClick={apply} variant="primary" size="sm">应用</UiButton></div>
  </>
  if (embedded) {
    return <div className="flex min-h-0 flex-auto flex-col overflow-hidden" onClick={(event) => event.stopPropagation()}>{body}</div>
  }
  return <section role="dialog" aria-label="列筛选" data-quote-column-filter-menu style={style} className="fixed z-[70] flex w-[292px] flex-col overflow-hidden rounded-md border border-[#d4e0df] bg-white text-left font-normal shadow-xl shadow-brand-ink/15" onClick={(event) => event.stopPropagation()}>{body}</section>
}
