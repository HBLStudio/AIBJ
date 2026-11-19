import {
  AlignLeft,
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowUp,
  CalendarDays,
  ChevronDown,
  CircleDot,
  Filter,
  Hash,
  Image as ImageIcon,
  ListFilter,
  MoveDown,
  MoveUp,
  Plus,
  Search,
  UserRound,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  QuoteListColumnFilterMenu,
  type QuoteListColumnFilter,
  type QuoteListColumnFilterMeta,
} from './QuoteListColumnFilter'
import type {
  WorkspaceColumnFilter,
  WorkspaceColumnFilterMeta,
  WorkspaceFilterLogic,
  WorkspaceSortRule,
} from './workspaceListModel'
import {
  clearWorkspaceFilterSortDraft,
  createWorkspaceFilterSortDraft,
  removeWorkspaceFilterDraft,
  replaceWorkspaceFilterDraftField,
  updateWorkspaceFilterDraft,
  workspaceFilterSortCount,
  type WorkspaceFilterSortDraft,
} from './workspaceFilterSort'

export type WorkspaceFilterFieldOption = {
  field: string
  label: string
  icon?: LucideIcon
  /** Keep the source order for schema driven tables such as 数据管理. */
  preserveOrder?: boolean
}

export type WorkspaceFilterEditorArgs = {
  field: string
  meta: WorkspaceColumnFilterMeta | undefined
  selectedFilter: WorkspaceColumnFilter | undefined
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
}

type WorkspaceFilterSortControlProps = {
  fields: WorkspaceFilterFieldOption[]
  filters: WorkspaceColumnFilter[]
  filterLogic?: WorkspaceFilterLogic
  sorts?: WorkspaceSortRule[]
  /** @deprecated Use filterLogic and sorts. */
  sort?: WorkspaceSortRule | null
  group?: string | null
  filterMeta: Map<string, WorkspaceColumnFilterMeta>
  fieldLabel?: (field: string) => string
  valueLabel?: (filter: WorkspaceColumnFilter) => string
  onApply: (filters: WorkspaceColumnFilter[], filterLogic: WorkspaceFilterLogic, sorts: WorkspaceSortRule[]) => void
  onClearGroup?: () => void
  renderFilterEditor?: (args: WorkspaceFilterEditorArgs) => ReactNode
  className?: string
  compact?: boolean
}

function defaultValueLabel(filter: WorkspaceColumnFilter) {
  if (filter.empty === 'empty') return '为空'
  if (filter.empty === 'not_empty') return '不为空'
  return filter.values.join('、') || '未设置'
}

function filterHasValue(filter: WorkspaceColumnFilter | undefined) {
  return Boolean(filter?.empty || filter?.values.length || filter?.secondaryValues?.length)
}

function fieldLabelFor(fields: WorkspaceFilterFieldOption[], field: string, fallback?: (field: string) => string) {
  return fallback?.(field) ?? fields.find((item) => item.field === field)?.label ?? field
}

function fieldVisual(meta: WorkspaceColumnFilterMeta | undefined, field: WorkspaceFilterFieldOption | undefined) {
  if (field?.icon) return { Icon: field.icon, color: 'text-[#087f68]', background: 'bg-[#eaf8f3]' }
  if (meta?.type === 'image') return { Icon: ImageIcon, color: 'text-[#8a5b13]', background: 'bg-[#fff4d9]' }
  if (meta?.type === 'number') return { Icon: Hash, color: 'text-[#3d67a5]', background: 'bg-[#eaf0ff]' }
  if (meta?.type === 'date') return { Icon: CalendarDays, color: 'text-[#7654a6]', background: 'bg-[#f2ecff]' }
  if (meta?.type === 'select' || meta?.type === 'materialStyle' || meta?.type === 'dualSelect') return { Icon: CircleDot, color: 'text-[#087f68]', background: 'bg-[#e5f7ef]' }
  if (field?.field.toLocaleLowerCase().includes('人')) return { Icon: UserRound, color: 'text-[#3d67a5]', background: 'bg-[#eaf0ff]' }
  return { Icon: AlignLeft, color: 'text-[#526d78]', background: 'bg-[#edf3f5]' }
}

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

function orderFields(fields: WorkspaceFilterFieldOption[]) {
  if (fields.some((field) => field.preserveOrder)) return fields
  return fields
    .map((field, index) => ({ field, index }))
    .sort((left, right) => (preferredFieldOrderMap.get(left.field.field) ?? 1000) - (preferredFieldOrderMap.get(right.field.field) ?? 1000) || left.index - right.index)
    .map(({ field }) => field)
}

function FieldPicker({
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
  const orderedFields = useMemo(() => orderFields(fields), [fields])
  const current = fields.find((field) => field.field === value)
  const visual = fieldVisual(value ? filterMeta.get(value) : undefined, current)
  const Icon = visual.Icon
  const disabledSet = useMemo(() => new Set(disabledFields), [disabledFields])
  const visibleFields = orderedFields.filter((field) => {
    const normalized = query.trim().toLocaleLowerCase()
    return !normalized || field.label.toLocaleLowerCase().includes(normalized) || field.field.toLocaleLowerCase().includes(normalized)
  })

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
      }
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
        className={`flex h-9 w-full min-w-0 items-center gap-2 rounded-md border bg-white px-2.5 text-left text-sm transition-colors ${open ? 'border-[#42aa93] ring-2 ring-[#d9f3eb]' : 'border-[#dce5e6] hover:border-[#9acabc]'}`}
      >
        <span className={`grid size-5 shrink-0 place-items-center rounded ${visual.background} ${visual.color}`}><Icon size={13} aria-hidden="true" /></span>
        <span className={`min-w-0 flex-1 truncate ${value ? 'text-[#2a3c45]' : 'text-[#7c8b90]'}`}>{current?.label ?? '选择字段'}</span>
        <ChevronDown size={14} className={`shrink-0 text-[#8aa19a] transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div role="listbox" aria-label={ariaLabel} className="ui-menu absolute left-0 top-[calc(100%+5px)] z-[90] w-[min(290px,calc(100vw-56px))] overflow-hidden rounded-lg border border-[#d4e0df] bg-white p-2 text-left shadow-xl shadow-[#17352b]/15">
          <label className="flex h-8 items-center gap-2 rounded-md border border-[#dce5e6] px-2 text-[#7c8b90] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]">
            <Search size={14} aria-hidden="true" />
            <input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索字段名称" aria-label="搜索字段名称" className="min-w-0 flex-1 bg-transparent text-xs text-[#2a3c45] outline-none placeholder:text-[#8a989d]" />
          </label>
          <div className="mt-1.5 max-h-56 overflow-y-auto overscroll-contain">
            {visibleFields.map((field) => {
              const itemVisual = fieldVisual(filterMeta.get(field.field), field)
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
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${field.field === value ? 'bg-[#eaf8f3] text-[#087f68]' : 'text-[#40525b] hover:bg-[#f5f9f7]'} disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  <span className={`grid size-5 shrink-0 place-items-center rounded ${itemVisual.background} ${itemVisual.color}`}><ItemIcon size={13} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1 truncate">{field.label}</span>
                  {field.field === value && <span className="text-[11px] font-medium text-[#087f68]">当前</span>}
                </button>
              )
            })}
            {visibleFields.length === 0 && <div className="px-2 py-5 text-center text-xs text-[#7c8b90]">没有匹配的字段</div>}
          </div>
        </div>
      )}
    </div>
  )
}

export function WorkspaceFilterFieldEditor({
  field,
  meta,
  selectedFilter,
  onFilter,
  displayValue,
  displaySecondaryValue = displayValue,
}: WorkspaceFilterEditorArgs & {
  displayValue?: (value: string) => string
  displaySecondaryValue?: (value: string) => string
}) {
  const valueLabel = displayValue ?? ((value: string) => value)
  const secondaryLabel = displaySecondaryValue ?? valueLabel
  const displayMeta: QuoteListColumnFilterMeta | undefined = meta
    ? {
      ...meta,
      options: meta.options.map(valueLabel),
      ...(meta.secondaryOptions ? { secondaryOptions: meta.secondaryOptions.map(secondaryLabel) } : {}),
    }
    : undefined
  const displayFilter: QuoteListColumnFilter | undefined = selectedFilter
    ? {
      ...selectedFilter,
      values: selectedFilter.values.map(valueLabel),
      ...(selectedFilter.secondaryValues ? { secondaryValues: selectedFilter.secondaryValues.map(secondaryLabel) } : {}),
    }
    : undefined
  const rawValues = new Map([...(selectedFilter?.values ?? []), ...(meta?.options ?? [])].map((value) => [valueLabel(value), value]))
  const rawSecondaryValues = new Map([...(selectedFilter?.secondaryValues ?? []), ...(meta?.secondaryOptions ?? [])].map((value) => [secondaryLabel(value), value]))

  return (
    <QuoteListColumnFilterMenu
      embedded
      hideSort
      hideCancel
      field={field}
      meta={displayMeta}
      selectedFilter={displayFilter}
      sortField=""
      onFilter={(next) => onFilter({
        ...next,
        values: next.values.map((value) => rawValues.get(value) ?? value),
        ...(next.secondaryValues ? { secondaryValues: next.secondaryValues.map((value) => rawSecondaryValues.get(value) ?? value) } : {}),
      })}
      onSort={() => undefined}
      onClose={() => undefined}
    />
  )
}

function FilterRow({
  index,
  field,
  fields,
  filterMeta,
  selectedFilter,
  occurrence,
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
  occurrence: number
  renderFilterEditor?: (args: WorkspaceFilterEditorArgs) => ReactNode
  onFieldChange: (nextField: string) => void
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
  onRemove: () => void
}) {
  const visual = fieldVisual(field ? filterMeta.get(field) : undefined, fields.find((item) => item.field === field))
  const Icon = visual.Icon
  const editor = field
    ? renderFilterEditor?.({ field, meta: filterMeta.get(field), selectedFilter, onFilter }) ?? (
      <WorkspaceFilterFieldEditor field={field} meta={filterMeta.get(field)} selectedFilter={selectedFilter} onFilter={onFilter} />
    )
    : <div className="rounded-md border border-dashed border-[#dce5e6] px-3 py-3 text-xs text-[#7c8b90]">请选择字段后设置条件。</div>

  return (
    <div data-workspace-filter-row className="rounded-lg border border-[#e1e9e8] bg-[#fbfdfc] p-2.5">
      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#eaf8f3] text-xs font-semibold text-[#087f68]">{index + 1}</span>
        <div className="min-w-0 flex-1">
          <FieldPicker value={field} fields={fields} filterMeta={filterMeta} onChange={onFieldChange} ariaLabel={`第${index + 1}条筛选字段`} />
        </div>
        {field && <span className={`hidden size-6 shrink-0 place-items-center rounded sm:grid ${visual.background} ${visual.color}`} title={fieldLabelFor(fields, field)}><Icon size={13} aria-hidden="true" /></span>}
        <button type="button" aria-label={`删除第${index + 1}条筛选条件`} title="删除条件" onClick={onRemove} className="grid size-8 shrink-0 place-items-center rounded-md text-[#7c8b90] hover:bg-[#fff7f5] hover:text-[#a94a36]"><X size={15} aria-hidden="true" /></button>
      </div>
      {field && <div className="mt-2.5 rounded-md border border-[#edf1f2] bg-white">{editor}</div>}
      {!field && <div className="mt-2">{editor}</div>}
      {occurrence > 0 && <span className="sr-only">字段重复条件 {occurrence + 1}</span>}
    </div>
  )
}

function SortRow({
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
  return (
    <div data-workspace-sort-row className="flex items-center gap-2 rounded-lg border border-[#e1e9e8] bg-[#fbfdfc] p-2.5">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#eaf0ff] text-xs font-semibold text-[#3d67a5]">{index + 1}</span>
      <div className="min-w-0 flex-1">
        <FieldPicker value={rule.field} fields={fields} filterMeta={filterMeta} disabledFields={disabledFields} onChange={onFieldChange} ariaLabel={`第${index + 1}级排序字段`} />
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-0.5 rounded-md bg-[#eef3f3] p-0.5" role="group" aria-label={`第${index + 1}级排序方向`}>
        <button type="button" aria-pressed={rule.direction === 'asc'} onClick={() => onDirectionChange('asc')} className={`grid size-7 place-items-center rounded text-xs ${rule.direction === 'asc' ? 'bg-white text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/70'}`} title="升序"><ArrowUp size={13} aria-hidden="true" /></button>
        <button type="button" aria-pressed={rule.direction === 'desc'} onClick={() => onDirectionChange('desc')} className={`grid size-7 place-items-center rounded text-xs ${rule.direction === 'desc' ? 'bg-white text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/70'}`} title="降序"><ArrowDown size={13} aria-hidden="true" /></button>
      </div>
      <div className="hidden shrink-0 items-center gap-0.5 sm:flex">
        <button type="button" aria-label="上移排序优先级" title="上移" disabled={!canMoveUp} onClick={() => onMove(-1)} className="grid size-7 place-items-center rounded text-[#607078] hover:bg-[#eaf8f3] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-30"><MoveUp size={14} aria-hidden="true" /></button>
        <button type="button" aria-label="下移排序优先级" title="下移" disabled={!canMoveDown} onClick={() => onMove(1)} className="grid size-7 place-items-center rounded text-[#607078] hover:bg-[#eaf8f3] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-30"><MoveDown size={14} aria-hidden="true" /></button>
      </div>
      <button type="button" aria-label={`删除第${index + 1}级排序`} title="删除排序" onClick={onRemove} className="grid size-7 shrink-0 place-items-center rounded text-[#7c8b90] hover:bg-[#fff7f5] hover:text-[#a94a36]"><X size={14} aria-hidden="true" /></button>
    </div>
  )
}

export function WorkspaceFilterSortControl({
  fields,
  filters,
  filterLogic = 'and',
  sorts,
  sort,
  group,
  filterMeta,
  fieldLabel,
  valueLabel = defaultValueLabel,
  onApply,
  onClearGroup,
  renderFilterEditor,
  className,
  compact = false,
}: WorkspaceFilterSortControlProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const conditionsTriggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const conditionsPanelRef = useRef<HTMLElement>(null)
  const summaryRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [conditionsOpen, setConditionsOpen] = useState(false)
  const [visibleLimit, setVisibleLimit] = useState(1)
  const appliedSorts = useMemo(() => sorts ?? (sort ? [sort] : []), [sort, sorts])
  const [draft, setDraft] = useState<WorkspaceFilterSortDraft>(() => createWorkspaceFilterSortDraft({ filters, filterLogic, sorts: appliedSorts }))
  const [draftFields, setDraftFields] = useState<string[]>(() => filters.map((filter) => filter.field))
  const appliedItems = [
    ...filters.map((filter, index) => ({
      key: `filter:${index}:${filter.field}`,
      kind: filterLogic === 'or' ? '筛选（或）' : '筛选',
      label: `${fieldLabelFor(fields, filter.field, fieldLabel)}：${valueLabel(filter)}`,
      removeLabel: `清除${fieldLabelFor(fields, filter.field, fieldLabel)}条件`,
      remove: () => onApply(filters.filter((_, filterIndex) => filterIndex !== index), filters.length <= 1 ? 'and' : filterLogic, appliedSorts),
    })),
    ...appliedSorts.map((rule, index) => ({
      key: `sort:${index}:${rule.field}`,
      kind: `排序 ${index + 1}`,
      label: `${fieldLabelFor(fields, rule.field, fieldLabel)}：${rule.direction === 'asc' ? '升序' : '降序'}`,
      removeLabel: `清除第${index + 1}级排序`,
      remove: () => onApply(filters, filterLogic, appliedSorts.filter((_, sortIndex) => sortIndex !== index)),
    })),
    ...(group && onClearGroup ? [{
      key: 'group',
      kind: '分组',
      label: `分组：${fieldLabelFor(fields, group, fieldLabel)}`,
      removeLabel: `清除${fieldLabelFor(fields, group, fieldLabel)}分组`,
      remove: onClearGroup,
    }] : []),
  ]
  const count = filters.length + appliedSorts.length
  const panelCount = workspaceFilterSortCount(draft)

  useEffect(() => {
    if (!summaryRef.current) return
    const observer = new ResizeObserver(([entry]) => setVisibleLimit(entry.contentRect.width >= 340 ? 2 : 1))
    observer.observe(summaryRef.current)
    return () => observer.disconnect()
  }, [appliedItems.length])

  useEffect(() => {
    if (!open) return
    setDraft(createWorkspaceFilterSortDraft({ filters, filterLogic, sorts: appliedSorts }))
    setDraftFields(filters.map((filter) => filter.field))
  }, [appliedSorts, filters, filterLogic, open])

  useEffect(() => {
    if (!open && !conditionsOpen) return
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
        setConditionsOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (open) {
        setOpen(false)
        triggerRef.current?.focus({ preventScroll: true })
      } else {
        setConditionsOpen(false)
        conditionsTriggerRef.current?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('pointerdown', closeOnOutside, true)
    document.addEventListener('keydown', closeOnEscape)
    if (open) panelRef.current?.focus({ preventScroll: true })
    else conditionsPanelRef.current?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside, true)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [conditionsOpen, open])

  const openPanel = () => {
    setDraft(createWorkspaceFilterSortDraft({ filters, filterLogic, sorts: appliedSorts }))
    setDraftFields(filters.map((filter) => filter.field))
    setConditionsOpen(false)
    setOpen((current) => !current)
  }

  const apply = () => {
    const nextFilters = draft.filters.filter(filterHasValue)
    const nextSorts = draft.sorts.filter((rule) => rule.field)
    onApply(nextFilters, nextFilters.length > 1 ? draft.filterLogic : 'and', nextSorts)
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  const clearAll = () => {
    const cleared = clearWorkspaceFilterSortDraft(draft)
    setDraft(cleared)
    setDraftFields([])
    onApply([], 'and', [])
    onClearGroup?.()
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  const clearAllApplied = () => {
    onApply([], 'and', [])
    onClearGroup?.()
    setConditionsOpen(false)
    conditionsTriggerRef.current?.focus({ preventScroll: true })
  }

  const addCondition = () => {
    if (!fields.length || draftFields.length >= 12) return
    const used = new Set(draftFields)
    const next = fields.find((field) => !used.has(field.field))?.field ?? fields[0]!.field
    setDraftFields((current) => [...current, next])
  }

  const updateField = (index: number, nextField: string) => {
    const currentField = draftFields[index] ?? ''
    const occurrence = currentField ? draftFields.slice(0, index + 1).filter((field) => field === currentField).length - 1 : 0
    setDraftFields((current) => current.map((field, fieldIndex) => fieldIndex === index ? nextField : field))
    setDraft((current) => replaceWorkspaceFilterDraftField(current, currentField, nextField, occurrence))
  }

  const removeRow = (index: number) => {
    const currentField = draftFields[index] ?? ''
    const occurrence = currentField ? draftFields.slice(0, index + 1).filter((field) => field === currentField).length - 1 : 0
    setDraftFields((current) => current.filter((_, fieldIndex) => fieldIndex !== index))
    setDraft((current) => currentField ? removeWorkspaceFilterDraft(current, currentField, occurrence) : current)
  }

  const updateFilter = (field: string, occurrence: number, next: Omit<WorkspaceColumnFilter, 'field'>) => {
    setDraft((current) => updateWorkspaceFilterDraft(current, field, next, occurrence))
  }

  const addSort = () => {
    setDraft((current) => {
      if (current.sorts.length >= 3 || !fields.length) return current
      const used = new Set(current.sorts.map((rule) => rule.field))
      const field = fields.find((item) => !used.has(item.field))?.field ?? fields[0]!.field
      return { ...current, sorts: [...current.sorts, { field, direction: 'asc' }] }
    })
  }

  const moveSort = (index: number, direction: -1 | 1) => {
    setDraft((current) => {
      const target = index + direction
      if (target < 0 || target >= current.sorts.length) return current
      const next = current.sorts.slice()
      const [item] = next.splice(index, 1)
      if (!item) return current
      next.splice(target, 0, item)
      return { ...current, sorts: next }
    })
  }

  return (
    <div ref={rootRef} className={`relative flex w-full min-w-0 items-center gap-1.5 ${className ?? ''}`}>
      <button ref={triggerRef} type="button" data-workspace-filter-sort-trigger aria-haspopup="dialog" aria-expanded={open} onClick={openPanel} className={`inline-flex ${compact ? 'h-9' : 'h-10'} min-w-0 shrink-0 items-center gap-1.5 rounded-control border px-2.5 text-[13px] transition-colors lg:w-[154px] ${open || count ? 'border-[#8fc8b9] bg-[#f4fcf8] text-[#087f68]' : 'border-border bg-surface text-muted hover:border-border-strong hover:text-brand'}`}>
        <Filter size={15} className="shrink-0" aria-hidden="true" /><span className="truncate">筛选和排序</span>{count > 0 && <span data-workspace-filter-sort-count className="max-lg:hidden rounded-full bg-[#087f68] px-1.5 text-[11px] font-semibold leading-5 text-white">{count}</span>}<ChevronDown size={14} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      <div ref={summaryRef} role="group" aria-label="已应用筛选和排序" data-workspace-filter-sort-summary className={`relative flex ${compact ? 'h-9' : 'h-10'} min-w-0 flex-1 items-center gap-1.5 overflow-hidden`}>
        {appliedItems.length === 0 ? <span className="min-w-0 truncate text-xs text-[#7c8b90]">暂无筛选或排序</span> : <>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">{appliedItems.slice(0, visibleLimit).map((item) => <button key={item.key} data-condition-summary type="button" title={item.removeLabel} aria-label={item.removeLabel} onClick={item.remove} className="inline-flex h-7 min-w-[42px] flex-1 items-center gap-1 rounded border border-[#cfe7df] bg-[#f4fcf8] px-1.5 text-xs text-[#087f68] hover:bg-[#e8f7f0]">{item.kind.startsWith('排序') && <ArrowDownWideNarrow size={12} className="shrink-0" aria-hidden="true" />}<span className="min-w-0 truncate">{item.label}</span><X size={12} className="shrink-0" aria-hidden="true" /></button>)}</div>
          <button ref={conditionsTriggerRef} type="button" aria-label={`查看全部${appliedItems.length}项条件`} aria-haspopup="dialog" aria-expanded={conditionsOpen} onClick={() => { setOpen(false); setConditionsOpen((current) => !current) }} className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded px-1 text-xs text-[#087f68] hover:bg-[#eef8f5]">{appliedItems.length > visibleLimit ? `更多 +${appliedItems.length - visibleLimit}` : `条件 ${appliedItems.length}`}<ChevronDown size={13} aria-hidden="true" /></button>
        </>}
        {conditionsOpen && <section ref={conditionsPanelRef} role="dialog" tabIndex={-1} aria-label="筛选和排序条件" className="ui-menu absolute left-0 top-[calc(100%+8px)] z-[60] w-[min(430px,calc(100vw-48px))] rounded-lg border border-[#d4e0df] bg-white p-3 text-[#2a3c45] shadow-xl shadow-[#17352b]/15 outline-none" onPointerDown={(event) => event.stopPropagation()}>
          <div className="mb-2 flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5 text-sm font-semibold"><ListFilter size={15} className="text-[#087f68]" />已应用条件 <span className="text-xs font-normal text-[#7c8b90]">共 {appliedItems.length} 项</span></span><button type="button" onClick={clearAllApplied} className="rounded px-2 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除全部</button></div>
          <div className="max-h-[min(360px,50vh)] space-y-1 overflow-y-auto overscroll-contain">{appliedItems.map((item) => <div key={item.key} className="flex items-start gap-2 rounded bg-[#f8faf9] px-2 py-2"><span className="mt-0.5 shrink-0 rounded bg-white px-1 py-0.5 text-[11px] text-[#7c8b90]">{item.kind}</span><span className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-6 [overflow-wrap:anywhere]">{item.label}</span><button type="button" title={item.removeLabel} aria-label={item.removeLabel} onClick={item.remove} className="grid size-7 shrink-0 place-items-center rounded text-[#7c8b90] hover:bg-white hover:text-[#a94a36]"><X size={14} aria-hidden="true" /></button></div>)}</div>
        </section>}
      </div>
      {open && <section ref={panelRef} role="dialog" tabIndex={-1} aria-label="筛选和排序" data-workspace-filter-sort-panel className="ui-menu absolute left-0 top-[calc(100%+8px)] z-[70] flex w-[min(660px,calc(100vw-24px))] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border border-[#d4e0df] bg-white text-left shadow-xl shadow-[#17352b]/15 outline-none" onPointerDown={(event) => event.stopPropagation()}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#edf1f2] bg-[#fbfdfc] px-4 py-3"><div className="min-w-0"><h2 className="text-sm font-semibold text-[#2a3c45]">筛选和排序</h2><p className="mt-0.5 text-xs text-[#7c8b90]">先设置筛选条件，再按优先级排列排序字段。</p></div><div className="flex shrink-0 items-center gap-2"><span className="rounded-full bg-[#eaf8f3] px-2 py-0.5 text-xs font-medium text-[#087f68]">{panelCount} 项</span><button type="button" onClick={clearAll} className="rounded px-1.5 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除全部</button></div></div>
        <div className="min-h-0 max-h-[min(680px,calc(100vh-150px))] overflow-y-auto overscroll-contain px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><h3 className="text-xs font-semibold text-[#52645c]">筛选条件</h3><span className="text-[11px] text-[#8a989d]">多条条件之间</span><div className="inline-flex rounded-md border border-[#dce5e6] bg-white p-0.5 text-[11px]" role="group" aria-label="筛选条件关系"><button type="button" aria-pressed={draft.filterLogic === 'and'} onClick={() => setDraft((current) => ({ ...current, filterLogic: 'and' }))} className={`rounded px-2 py-1 ${draft.filterLogic === 'and' ? 'bg-[#eaf8f3] font-semibold text-[#087f68]' : 'text-[#607078] hover:bg-[#f4f7f6]'}`}>且</button><button type="button" aria-pressed={draft.filterLogic === 'or'} onClick={() => setDraft((current) => ({ ...current, filterLogic: 'or' }))} className={`rounded px-2 py-1 ${draft.filterLogic === 'or' ? 'bg-[#eaf8f3] font-semibold text-[#087f68]' : 'text-[#607078] hover:bg-[#f4f7f6]'}`}>或</button></div></div><button type="button" onClick={addCondition} disabled={!fields.length || draftFields.length >= 12} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#087f68] hover:bg-[#eef8f5] disabled:cursor-not-allowed disabled:opacity-40"><Plus size={14} aria-hidden="true" />添加条件</button></div>
          <p className="mt-1 text-[11px] leading-5 text-[#8a989d]">{draft.filterLogic === 'and' ? '满足全部条件的记录会显示。' : '满足任意一条条件的记录会显示。'}</p>
          <div className="mt-2 space-y-1.5">{draftFields.length === 0 && <div className="rounded-lg border border-dashed border-[#dce5e6] px-3 py-5 text-center text-xs text-[#7c8b90]">暂未添加筛选条件。</div>}{draftFields.map((field, index) => { const occurrence = field ? draftFields.slice(0, index + 1).filter((item) => item === field).length - 1 : 0; return <div key={`${index}:${field}`}><FilterRow index={index} field={field} fields={fields} filterMeta={filterMeta} selectedFilter={field ? draft.filters.filter((item) => item.field === field)[occurrence] : undefined} occurrence={occurrence} renderFilterEditor={renderFilterEditor} onFieldChange={(nextField) => updateField(index, nextField)} onFilter={(next) => { if (field) updateFilter(field, occurrence, next) }} onRemove={() => removeRow(index)} />{index < draftFields.length - 1 && <div className="flex h-5 items-center gap-2 px-3"><span className="rounded-full bg-[#eaf8f3] px-2 py-0.5 text-[11px] font-semibold text-[#087f68]">{draft.filterLogic === 'and' ? '且' : '或'}</span><span className="h-px flex-1 bg-[#edf1f2]" /></div>}</div> })}</div>
          <div className="mt-4 border-t border-[#edf1f2] pt-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><h3 className="text-xs font-semibold text-[#52645c]">排序</h3><span className="text-[11px] text-[#8a989d]">最多 3 级，越靠前优先级越高</span></div><button type="button" onClick={addSort} disabled={!fields.length || draft.sorts.length >= 3} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#087f68] hover:bg-[#eef8f5] disabled:cursor-not-allowed disabled:opacity-40"><Plus size={14} aria-hidden="true" />添加排序</button></div>{draft.sorts.length === 0 ? <div className="mt-2 rounded-lg border border-dashed border-[#dce5e6] px-3 py-4 text-center text-xs text-[#7c8b90]">暂未设置排序，列表使用默认顺序。</div> : <div className="mt-2 space-y-1.5">{draft.sorts.map((rule, index) => <SortRow key={`${index}:${rule.field}`} index={index} rule={rule} fields={fields} filterMeta={filterMeta} disabledFields={draft.sorts.filter((_, itemIndex) => itemIndex !== index).map((item) => item.field)} onFieldChange={(field) => setDraft((current) => ({ ...current, sorts: current.sorts.map((item, itemIndex) => itemIndex === index ? { ...item, field } : item) }))} onDirectionChange={(direction) => setDraft((current) => ({ ...current, sorts: current.sorts.map((item, itemIndex) => itemIndex === index ? { ...item, direction } : item) }))} onMove={(direction) => moveSort(index, direction)} onRemove={() => setDraft((current) => ({ ...current, sorts: current.sorts.filter((_, itemIndex) => itemIndex !== index) }))} canMoveUp={index > 0} canMoveDown={index < draft.sorts.length - 1} />)}</div>}</div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#edf1f2] bg-[#fbfcfc] px-4 py-2.5"><button type="button" onClick={() => { setOpen(false); triggerRef.current?.focus({ preventScroll: true }) }} className="h-8 rounded-md px-2.5 text-xs font-medium text-[#607078] hover:bg-[#f1f5f4]">取消</button><button type="button" onClick={apply} className="h-8 rounded-md bg-[#087f68] px-3 text-xs font-semibold text-white hover:bg-[#076a57]">应用</button></div>
      </section>}
    </div>
  )
}

export function WorkspaceColumnFilterMenu({ field, meta, selectedFilter, sortField, style, onFilter, onSort, onClose }: {
  field: string
  meta: WorkspaceColumnFilterMeta | undefined
  selectedFilter: WorkspaceColumnFilter | undefined
  sortField: string
  style: { left: number; top: number; maxHeight?: number }
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
  onSort: (direction: 'asc' | 'desc' | null) => void
  onClose: () => void
}) {
  return <QuoteListColumnFilterMenu field={field} meta={meta as QuoteListColumnFilterMeta | undefined} selectedFilter={selectedFilter as QuoteListColumnFilter | undefined} sortField={sortField} style={style} onFilter={onFilter} onSort={onSort} onClose={onClose} />
}
