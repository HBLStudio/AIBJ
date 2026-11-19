import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDot,
  Hash,
  Image as ImageIcon,
  MoveDown,
  MoveUp,
  Search,
  UserRound,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { WorkspaceColumnFilter, WorkspaceColumnFilterMeta, WorkspaceSortRule } from './workspaceListModel'
import {
  workspaceFilterOperatorOptions,
  type WorkspaceFilterOperator,
} from './workspaceFilterSort'
import type { WorkspaceFilterEditorArgs, WorkspaceFilterFieldOption } from './workspaceFilterTypes'

const preferredFieldOrder = [
  'status', 'laborStatus', 'orderStatus',
  'sku', 'businessSku', 'followerSku', 'recordId',
  'image', 'productImage', 'productImages',
  'materialStyle', 'material', 'style',
  'productionRequirements', 'followerRequirements', 'supplierNotes',
  'orderType', 'urgency', 'orderQuantity', 'quantity',
  'salesperson', 'handler', 'quoter', 'purchaser', 'supplier',
  'finalAmount', 'finalPrice', 'purchaseCost', 'plateFee', 'finalPlateFee',
  'createdAt', 'updatedAt', 'pushedAt',
]
const preferredFieldOrderMap = new Map(preferredFieldOrder.map((field, index) => [field, index]))

export function orderWorkspaceFilterFields(fields: WorkspaceFilterFieldOption[]) {
  if (fields.some((field) => field.preserveOrder)) return fields
  return fields
    .map((field, index) => ({ field, index }))
    .sort((left, right) => (preferredFieldOrderMap.get(left.field.field) ?? 1000) - (preferredFieldOrderMap.get(right.field.field) ?? 1000) || left.index - right.index)
    .map(({ field }) => field)
}

export function workspaceFilterFieldLabel(fields: WorkspaceFilterFieldOption[], field: string, fallback?: (field: string) => string) {
  return fallback?.(field) ?? fields.find((item) => item.field === field)?.label ?? field
}

export function workspaceFilterFieldVisual(meta: WorkspaceColumnFilterMeta | undefined, field: WorkspaceFilterFieldOption | undefined) {
  if (field?.icon) return { Icon: field.icon, color: 'text-[#087f68]', background: 'bg-[#eaf8f3]' }
  if (meta?.type === 'image') return { Icon: ImageIcon, color: 'text-[#8a5b13]', background: 'bg-[#fff4d9]' }
  if (meta?.type === 'number') return { Icon: Hash, color: 'text-[#3d67a5]', background: 'bg-[#eaf0ff]' }
  if (meta?.type === 'date') return { Icon: CalendarDays, color: 'text-[#7654a6]', background: 'bg-[#f2ecff]' }
  if (meta?.type === 'select' || meta?.type === 'materialStyle' || meta?.type === 'dualSelect') return { Icon: CircleDot, color: 'text-[#087f68]', background: 'bg-[#e5f7ef]' }
  if (field?.field.toLocaleLowerCase().includes('人')) return { Icon: UserRound, color: 'text-[#3d67a5]', background: 'bg-[#eaf0ff]' }
  return { Icon: AlignLeft, color: 'text-[#526d78]', background: 'bg-[#edf3f5]' }
}

function filterType(meta: WorkspaceColumnFilterMeta | undefined): WorkspaceColumnFilterMeta['type'] {
  return meta?.type ?? 'text'
}

export function defaultWorkspaceFilterOperator(meta: WorkspaceColumnFilterMeta | undefined): WorkspaceFilterOperator {
  const type = filterType(meta)
  if (type === 'image') return 'empty'
  if (type === 'text' || type === 'materialStyle' || type === 'dualSelect') return 'contains'
  return 'equals'
}

function selectedOperator(filter: WorkspaceColumnFilter | undefined, meta: WorkspaceColumnFilterMeta | undefined): WorkspaceFilterOperator {
  return filter?.empty ?? filter?.operator ?? defaultWorkspaceFilterOperator(meta)
}

function isEmptyOperator(operator: WorkspaceFilterOperator) {
  return operator === 'empty' || operator === 'not_empty'
}

function personField(field: string, label: string) {
  return /人|salesperson|handler|quoter|purchaser|applicant|creator|owner/i.test(`${field} ${label}`)
}

export function FieldPicker({
  value,
  fields,
  filterMeta,
  onChange,
  ariaLabel,
  disabledFields = [],
}: {
  value: string
  fields: WorkspaceFilterFieldOption[]
  filterMeta: Map<string, WorkspaceColumnFilterMeta>
  onChange: (field: string) => void
  ariaLabel: string
  disabledFields?: string[]
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const orderedFields = useMemo(() => orderWorkspaceFilterFields(fields), [fields])
  const current = fields.find((field) => field.field === value)
  const visual = workspaceFilterFieldVisual(value ? filterMeta.get(value) : undefined, current)
  const Icon = visual.Icon
  const disabledSet = useMemo(() => new Set(disabledFields), [disabledFields])
  const normalized = query.trim().toLocaleLowerCase()
  const visibleFields = orderedFields.filter((field) => !normalized || field.label.toLocaleLowerCase().includes(normalized) || field.field.toLocaleLowerCase().includes(normalized))

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    requestAnimationFrame(() => inputRef.current?.focus())
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((currentOpen) => !currentOpen)}
         className={`flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md border bg-white px-2 text-left text-[13px] transition-colors ${open ? 'border-[#42aa93] ring-2 ring-[#d9f3eb]' : 'border-[#dce5e6] hover:border-[#9acabc]'}`}
      >
        <span className={`grid size-[18px] shrink-0 place-items-center rounded ${visual.background} ${visual.color}`}><Icon size={12} aria-hidden="true" /></span>
        <span className={`min-w-0 flex-1 truncate ${value ? 'text-[#2a3c45]' : 'text-[#7c8b90]'}`}>{current?.label ?? '选择字段'}</span>
        <ChevronDown size={13} className={`shrink-0 text-[#8aa19a] transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div role="listbox" aria-label={ariaLabel} className="absolute left-0 top-[calc(100%+4px)] z-[100] w-[min(220px,calc(100vw-24px))] overflow-hidden rounded-md border border-[#d4e0df] bg-white p-1 text-left shadow-xl shadow-[#17352b]/15">
          <label className="flex h-7 items-center gap-1.5 rounded border border-[#dce5e6] px-2 text-[#7c8b90] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]">
            <Search size={13} aria-hidden="true" />
            <input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索字段" aria-label="搜索字段" className="min-w-0 flex-1 bg-transparent text-[11px] text-[#2a3c45] outline-none placeholder:text-[#8a989d]" />
          </label>
          <div className="mt-1 max-h-[216px] overflow-y-auto overscroll-contain">
            {visibleFields.map((field) => {
              const itemVisual = workspaceFilterFieldVisual(filterMeta.get(field.field), field)
              const ItemIcon = itemVisual.Icon
              const disabled = disabledSet.has(field.field) && field.field !== value
              return (
                <button
                  key={field.field}
                  type="button"
                  role="option"
                  aria-selected={field.field === value}
                  disabled={disabled}
                  onClick={() => { onChange(field.field); setOpen(false); setQuery('') }}
                  className={`flex h-7 w-full items-center gap-1.5 rounded px-2 text-left text-[13px] ${field.field === value ? 'bg-[#edf6ff] text-[#2467c6]' : 'text-[#40525b] hover:bg-[#f5f9f7]'} disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  <span className={`grid size-[18px] shrink-0 place-items-center rounded ${itemVisual.background} ${itemVisual.color}`}><ItemIcon size={12} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1 truncate">{field.label}</span>
                  {field.field === value && <Check size={14} className="shrink-0 text-[#2467c6]" aria-hidden="true" />}
                </button>
              )
            })}
            {visibleFields.length === 0 && <div className="px-2 py-4 text-center text-xs text-[#7c8b90]">没有匹配的字段</div>}
          </div>
        </div>
      )}
    </div>
  )
}

function OperatorPicker({ value, meta, onChange, ariaLabel }: {
  value: WorkspaceFilterOperator
  meta: WorkspaceColumnFilterMeta | undefined
  onChange: (value: WorkspaceFilterOperator) => void
  ariaLabel: string
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const options = workspaceFilterOperatorOptions(filterType(meta))
  const label = options.find((item) => item.value === value)?.label ?? '等于'

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false) } }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', escape) }
  }, [open])

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen((current) => !current)} className={`flex h-8 w-full items-center justify-between gap-1 rounded-md border bg-white px-2 text-[13px] text-[#40525b] ${open ? 'border-[#42aa93] ring-2 ring-[#d9f3eb]' : 'border-[#dce5e6] hover:border-[#9acabc]'}`}>
        <span className="truncate">{label}</span><ChevronDown size={13} className={`shrink-0 text-[#8aa19a] transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && <div role="listbox" aria-label={ariaLabel} className="absolute left-0 top-[calc(100%+4px)] z-[100] w-[136px] overflow-hidden rounded-md border border-[#d4e0df] bg-white p-1 text-left shadow-xl shadow-[#17352b]/15">
        {options.map((item) => <button key={item.value} type="button" role="option" aria-selected={item.value === value} onClick={() => { onChange(item.value); setOpen(false) }} className={`flex h-7 w-full items-center justify-between rounded px-2 text-[13px] ${item.value === value ? 'bg-[#edf6ff] text-[#2467c6]' : 'text-[#40525b] hover:bg-[#f5f9f7]'}`}><span>{item.label}</span>{item.value === value && <Check size={13} aria-hidden="true" />}</button>)}
      </div>}
    </div>
  )
}

function SearchableValuePicker({
  field,
  label,
  values,
  options,
  displayValue,
  onChange,
  placeholder = '请选择选项',
  secondary = false,
}: {
  field: string
  label: string
  values: string[]
  options: string[]
  displayValue: (value: string) => string
  onChange: (values: string[]) => void
  placeholder?: string
  secondary?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const visible = options.filter((option) => displayValue(option).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const summaryValues = values.map(displayValue)
  const summary = summaryValues.length === 0 ? placeholder : summaryValues.length === 1 ? summaryValues[0]! : `${summaryValues[0]} 等 ${summaryValues.length} 项`
  const isPerson = personField(field, label)

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false) } }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    requestAnimationFrame(() => inputRef.current?.focus())
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', escape) }
  }, [open])

  const toggle = (option: string) => {
    onChange(values.includes(option) ? values.filter((item) => item !== option) : [...values, option])
  }

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen((current) => !current)} className={`flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md border bg-white px-2 text-left text-[13px] ${open ? 'border-[#42aa93] ring-2 ring-[#d9f3eb]' : 'border-[#dce5e6] hover:border-[#9acabc]'}`}>
        <span className={`min-w-0 flex-1 truncate ${values.length ? 'text-[#2a3c45]' : 'text-[#8a989d]'}`}>{summary}</span>
        {values.length > 1 && <span className="shrink-0 rounded bg-[#edf6ff] px-1.5 text-[11px] font-medium text-[#2467c6]">{values.length}</span>}
        <ChevronDown size={13} className={`shrink-0 text-[#8aa19a] transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && <div role="listbox" aria-label={label} className={`absolute left-0 top-[calc(100%+4px)] z-[100] w-[min(220px,calc(100vw-24px))] overflow-hidden rounded-md border border-[#d4e0df] bg-white p-1 text-left shadow-xl shadow-[#17352b]/15 ${secondary ? 'w-[200px]' : ''}`}>
        <label className="flex h-7 items-center gap-1.5 rounded border border-[#dce5e6] px-2 text-[#7c8b90] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]">
          <Search size={12} aria-hidden="true" /><input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`搜索${label}`} aria-label={`搜索${label}`} className="min-w-0 flex-1 bg-transparent text-[11px] text-[#2a3c45] outline-none placeholder:text-[#8a989d]" />
        </label>
        <div className="mt-1 max-h-[176px] overflow-y-auto">
          {visible.map((option) => {
            const selected = values.includes(option)
            return <button key={option} type="button" role="option" aria-selected={selected} onClick={() => toggle(option)} className={`flex min-h-7 w-full items-center gap-1.5 rounded px-2 text-left text-[13px] ${selected ? 'bg-[#edf6ff] text-[#2467c6]' : 'text-[#40525b] hover:bg-[#f5f9f7]'}`}>
              {isPerson ? <span className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[#65b13a] text-[9px] font-semibold text-white">{displayValue(option).slice(0, 1)}</span> : <span className="grid size-[18px] shrink-0 place-items-center rounded border border-[#dce5e6] text-[#8a989d]">{selected ? <Check size={12} aria-hidden="true" /> : null}</span>}
              <span className="min-w-0 flex-1 truncate">{displayValue(option)}</span>
              {isPerson && selected && <Check size={14} className="shrink-0 text-[#2467c6]" aria-hidden="true" />}
            </button>
          })}
          {visible.length === 0 && <div className="px-2 py-3 text-center text-xs text-[#7c8b90]">没有匹配的选项</div>}
        </div>
      </div>}
    </div>
  )
}

function ValueInput({ value, type, label, onChange }: { value: string; type: 'text' | 'number' | 'date'; label: string; onChange: (value: string) => void }) {
  return <input type={type} inputMode={type === 'number' ? 'decimal' : undefined} value={value} onChange={(event) => onChange(event.target.value)} aria-label={label} placeholder={type === 'date' ? '请选择日期' : type === 'number' ? '请输入数值' : '请输入内容'} className="h-8 w-full min-w-0 rounded-md border border-[#dce5e6] bg-white px-2 text-[13px] text-[#2a3c45] outline-none placeholder:text-[#8a989d] focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]" />
}

export function WorkspaceInlineValueEditor({
  field,
  meta,
  selectedFilter,
  operator,
  onFilter,
  displayValue = (value) => value,
  displaySecondaryValue = displayValue,
}: WorkspaceFilterEditorArgs & { operator: WorkspaceFilterOperator; displayValue?: (value: string) => string; displaySecondaryValue?: (value: string) => string }) {
  const type = filterType(meta)
  const values = selectedFilter?.values ?? []
  const secondaryValues = selectedFilter?.secondaryValues ?? []
  const commit = (nextValues: string[], nextSecondaryValues = secondaryValues) => onFilter({
    values: nextValues,
    ...(nextSecondaryValues.length ? { secondaryValues: nextSecondaryValues } : {}),
    ...(isEmptyOperator(operator) ? { empty: operator } : { operator: operator as Exclude<WorkspaceFilterOperator, 'empty' | 'not_empty'> }),
  })
  if (isEmptyOperator(operator) || type === 'image') return <div className="flex h-8 items-center px-2 text-[11px] text-[#8a989d]">{operator === 'not_empty' ? '显示已填写的记录' : '显示为空的记录'}</div>
  if (type === 'select') return <SearchableValuePicker field={field} label="候选值" values={values} options={meta?.options ?? []} displayValue={displayValue} onChange={(next) => commit(next)} />
  if (type === 'materialStyle' || type === 'dualSelect') return <div className="grid min-w-0 grid-cols-2 gap-1.5"><SearchableValuePicker field={field} label="材质" values={values} options={meta?.options ?? []} displayValue={displayValue} onChange={(next) => commit(next, secondaryValues)} /><SearchableValuePicker field={field} label="款式" values={secondaryValues} options={meta?.secondaryOptions ?? []} displayValue={displaySecondaryValue} onChange={(next) => commit(values, next)} secondary /></div>
  if (type === 'number') {
    const end = operator === 'between' ? values[1] ?? '' : ''
    return <div className="grid min-w-0 grid-cols-2 gap-1.5"><ValueInput value={values[0] ?? ''} type="number" label="输入数值" onChange={(next) => commit([next, ...(operator === 'between' ? [end] : [])])} />{operator === 'between' && <ValueInput value={end} type="number" label="输入结束数值" onChange={(next) => commit([values[0] ?? '', next])} />}</div>
  }
  if (type === 'date') {
    const end = operator === 'between' ? values[1] ?? '' : ''
    return <div className="grid min-w-0 grid-cols-2 gap-1.5"><ValueInput value={values[0] ?? ''} type="date" label="选择日期" onChange={(next) => commit([next, ...(operator === 'between' ? [end] : [])])} />{operator === 'between' && <ValueInput value={end} type="date" label="选择结束日期" onChange={(next) => commit([values[0] ?? '', next])} />}</div>
  }
  return <ValueInput value={values[0] ?? ''} type="text" label="输入筛选内容" onChange={(next) => commit(next ? [next] : [])} />
}

export function WorkspaceFilterConditionRow({
  index,
  field,
  fields,
  filterMeta,
  selectedFilter,
  renderFilterEditor,
  onFieldChange,
  onFilter,
  onRemove,
}: {
  index: number
  field: string
  fields: WorkspaceFilterFieldOption[]
  filterMeta: Map<string, WorkspaceColumnFilterMeta>
  selectedFilter: WorkspaceColumnFilter | undefined
  renderFilterEditor?: (args: WorkspaceFilterEditorArgs) => React.ReactNode
  onFieldChange: (nextField: string) => void
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
  onRemove: () => void
}) {
  const meta = filterMeta.get(field)
  const [operator, setOperator] = useState<WorkspaceFilterOperator>(() => selectedOperator(selectedFilter, meta))
  const nextOperator = selectedOperator(selectedFilter, meta)
  useEffect(() => setOperator(nextOperator), [nextOperator])
  const valueEditor = renderFilterEditor?.({
    field,
    meta,
    selectedFilter,
    operator,
    onOperatorChange: setOperator,
    onFilter,
  }) ?? <WorkspaceInlineValueEditor field={field} meta={meta} selectedFilter={selectedFilter} operator={operator} onFilter={onFilter} />

  const changeOperator = (next: WorkspaceFilterOperator) => {
    setOperator(next)
    if (isEmptyOperator(next)) {
      onFilter({ values: [], empty: next })
      return
    }
    const values = selectedFilter?.values ?? []
    onFilter({
      values,
      ...(selectedFilter?.secondaryValues?.length ? { secondaryValues: selectedFilter.secondaryValues } : {}),
      ...(values.length ? { operator: next as Exclude<WorkspaceFilterOperator, 'empty' | 'not_empty'> } : {}),
    })
  }

  return (
    <div data-workspace-filter-row className="grid min-w-0 grid-cols-[minmax(118px,1fr)_82px_minmax(150px,1.2fr)_22px] items-center gap-1">
      <FieldPicker value={field} fields={fields} filterMeta={filterMeta} onChange={onFieldChange} ariaLabel={`第${index + 1}条筛选字段`} />
      <OperatorPicker value={operator} meta={meta} onChange={changeOperator} ariaLabel={`第${index + 1}条筛选操作`} />
      <div className="min-w-0">{valueEditor}</div>
      <button type="button" aria-label={`删除第${index + 1}条筛选条件`} title="删除条件" onClick={onRemove} className="grid size-6 place-items-center rounded text-[#8a989d] hover:bg-[#fff7f5] hover:text-[#a94a36]"><X size={14} aria-hidden="true" /></button>
    </div>
  )
}

export function WorkspaceSortConditionRow({
  index,
  rule,
  fields,
  filterMeta,
  disabledFields = [],
  onFieldChange,
  onDirectionChange,
  onMove,
  onRemove,
  canMoveUp,
  canMoveDown,
}: {
  index: number
  rule: WorkspaceSortRule
  fields: WorkspaceFilterFieldOption[]
  filterMeta: Map<string, WorkspaceColumnFilterMeta>
  disabledFields?: string[]
  onFieldChange: (field: string) => void
  onDirectionChange: (direction: 'asc' | 'desc') => void
  onMove: (direction: -1 | 1) => void
  onRemove: () => void
  canMoveUp: boolean
  canMoveDown: boolean
}) {
  return <div data-workspace-sort-row className="grid min-w-0 grid-cols-[22px_minmax(150px,1fr)_84px_48px] items-center gap-1 border-b border-[#edf1f2] pb-1.5 last:border-b-0 last:pb-0">
    <span className="grid size-[22px] place-items-center rounded-full bg-[#edf6ff] text-[11px] font-semibold text-[#2467c6]">{index + 1}</span>
    <FieldPicker value={rule.field} fields={fields} filterMeta={filterMeta} disabledFields={disabledFields} onChange={onFieldChange} ariaLabel={`第${index + 1}级排序字段`} />
    <div className="grid h-8 grid-cols-2 gap-0.5 rounded-md bg-[#f0f4f4] p-0.5" role="group" aria-label={`第${index + 1}级排序方向`}>
      <button type="button" aria-label="升序" aria-pressed={rule.direction === 'asc'} onClick={() => onDirectionChange('asc')} className={`rounded text-xs ${rule.direction === 'asc' ? 'bg-white font-medium text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/75'}`} title="升序"><ArrowUp size={13} className="mx-auto" aria-hidden="true" /></button>
      <button type="button" aria-label="降序" aria-pressed={rule.direction === 'desc'} onClick={() => onDirectionChange('desc')} className={`rounded text-xs ${rule.direction === 'desc' ? 'bg-white font-medium text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/75'}`} title="降序"><ArrowDown size={13} className="mx-auto" aria-hidden="true" /></button>
    </div>
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" aria-label="上移排序优先级" title="上移" disabled={!canMoveUp} onClick={() => onMove(-1)} className="grid size-6 place-items-center rounded text-[#607078] hover:bg-[#eaf8f3] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-30"><MoveUp size={13} aria-hidden="true" /></button>
      <button type="button" aria-label="下移排序优先级" title="下移" disabled={!canMoveDown} onClick={() => onMove(1)} className="grid size-6 place-items-center rounded text-[#607078] hover:bg-[#eaf8f3] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-30"><MoveDown size={13} aria-hidden="true" /></button>
      <button type="button" aria-label={`删除第${index + 1}级排序`} title="删除排序" onClick={onRemove} className="grid size-6 place-items-center rounded text-[#8a989d] hover:bg-[#fff7f5] hover:text-[#a94a36]"><X size={14} aria-hidden="true" /></button>
    </div>
  </div>
}
