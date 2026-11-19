import {
  ArrowDownWideNarrow,
  CircleHelp,
  ChevronDown,
  Filter,
  ListFilter,
  Plus,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  updateWorkspaceFilterDraft,
  workspaceFilterPanelGeometry,
  type WorkspaceFilterSortDraft,
} from './workspaceFilterSort'
import type { WorkspaceFilterEditorArgs, WorkspaceFilterFieldOption } from './workspaceFilterTypes'
import {
  defaultWorkspaceFilterOperator,
  WorkspaceFilterConditionRow,
  WorkspaceInlineValueEditor,
  WorkspaceSortConditionRow,
} from './WorkspaceFilterCondition'
import { WorkspaceFilterModeSwitcher } from './WorkspaceFilterModeSwitcher'
import type { WorkspaceFilterInteractionMode } from './workspaceFilterMode'

export type { WorkspaceFilterEditorArgs, WorkspaceFilterFieldOption } from './workspaceFilterTypes'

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
  interactionMode?: WorkspaceFilterInteractionMode
  onInteractionModeChange?: (mode: WorkspaceFilterInteractionMode) => void
}

type PanelMode = 'filter' | 'sort' | null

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

function validDraftFilters(draft: WorkspaceFilterSortDraft) {
  return draft.filters.filter(filterHasValue)
}

function validDraftSorts(draft: WorkspaceFilterSortDraft) {
  return draft.sorts.filter((rule) => rule.field)
}

function filterOperatorLabel(filter: WorkspaceColumnFilter) {
  if (filter.empty === 'empty') return '为空'
  if (filter.empty === 'not_empty') return '不为空'
  const labels: Record<string, string> = {
    equals: '等于',
    notEquals: '不等于',
    contains: '包含',
    notContains: '不包含',
    before: '早于',
    after: '晚于',
    onOrBefore: '早于或等于',
    onOrAfter: '晚于或等于',
    greaterThan: '大于',
    greaterOrEqual: '大于等于',
    lessThan: '小于',
    lessOrEqual: '小于等于',
    between: '介于',
  }
  return filter.operator ? labels[filter.operator] ?? '' : ''
}

export function WorkspaceFilterFieldEditor({
  field,
  meta,
  selectedFilter,
  operator = defaultWorkspaceFilterOperator(meta),
  onFilter,
  displayValue = (value) => value,
  displaySecondaryValue = displayValue,
}: WorkspaceFilterEditorArgs & {
  displayValue?: (value: string) => string
  displaySecondaryValue?: (value: string) => string
}) {
  return (
    <WorkspaceInlineValueEditor
      field={field}
      meta={meta}
      selectedFilter={selectedFilter}
      operator={operator}
      onFilter={onFilter}
      displayValue={displayValue}
      displaySecondaryValue={displaySecondaryValue}
    />
  )
}

function createInitialFields(filters: WorkspaceColumnFilter[], fields: WorkspaceFilterFieldOption[]) {
  if (filters.length) return filters.map((filter) => filter.field)
  return fields[0]?.field ? [fields[0].field] : []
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
  interactionMode = 'multidimensional',
  onInteractionModeChange,
}: WorkspaceFilterSortControlProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [panel, setPanel] = useState<PanelMode>(null)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const appliedSorts = useMemo(() => sorts ?? (sort ? [sort] : []), [sort, sorts])
  const [draft, setDraft] = useState<WorkspaceFilterSortDraft>(() => createWorkspaceFilterSortDraft({ filters, filterLogic, sorts: appliedSorts }))
  const [draftFields, setDraftFields] = useState<string[]>(() => createInitialFields(filters, fields))
  const draftRef = useRef(draft)
  const draftFieldsRef = useRef(draftFields)

  const filterCount = filters.length
  const sortCount = appliedSorts.length
  const filterGeometry = workspaceFilterPanelGeometry('filter')
  const sortGeometry = workspaceFilterPanelGeometry('sort')
  const appliedItems = [
    ...filters.map((filter, index) => {
      const meta = filterMeta.get(filter.field)
      const operator = meta && (meta.type === 'number' || meta.type === 'date') && valueLabel !== defaultValueLabel
        ? ''
        : filterOperatorLabel(filter)
      const value = valueLabel(filter)
      return {
        key: `filter:${index}:${filter.field}`,
        kind: filterLogic === 'or' ? '筛选（任一）' : '筛选',
        label: `${fieldLabelFor(fields, filter.field, fieldLabel)}${operator ? ` ${operator}` : ''}${value ? ` ${value}` : ''}`,
        removeLabel: `清除${fieldLabelFor(fields, filter.field, fieldLabel)}条件`,
        remove: () => onApply(filters.filter((_, filterIndex) => filterIndex !== index), filters.length <= 1 ? 'and' : filterLogic, appliedSorts),
      }
    }),
    ...appliedSorts.map((rule, index) => ({
      key: `sort:${index}:${rule.field}`,
      kind: `排序 ${index + 1}`,
      label: `${fieldLabelFor(fields, rule.field, fieldLabel)} ${rule.direction === 'asc' ? '升序' : '降序'}`,
      removeLabel: `清除第${index + 1}级排序`,
      remove: () => onApply(filters, filterLogic, appliedSorts.filter((_, sortIndex) => sortIndex !== index)),
    })),
    ...(group && onClearGroup ? [{
      key: 'group',
      kind: '分组',
      label: `分组 ${fieldLabelFor(fields, group, fieldLabel)}`,
      removeLabel: `清除${fieldLabelFor(fields, group, fieldLabel)}分组`,
      remove: onClearGroup,
    }] : []),
  ]

  useEffect(() => {
    if (!panel && !summaryOpen) return
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setPanel(null)
        setSummaryOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setPanel(null)
      setSummaryOpen(false)
      triggerRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', closeOnOutside, true)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside, true)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [panel, summaryOpen])

  useEffect(() => {
    if (interactionMode === 'header') {
      setPanel(null)
      setSummaryOpen(false)
    }
  }, [interactionMode])

  const openPanel = (nextPanel: Exclude<PanelMode, null>) => {
    const nextDraft = createWorkspaceFilterSortDraft({ filters, filterLogic, sorts: appliedSorts })
    const nextFields = createInitialFields(filters, fields)
    draftRef.current = nextDraft
    draftFieldsRef.current = nextFields
    setDraft(nextDraft)
    setDraftFields(nextFields)
    setSummaryOpen(false)
    setPanel((current) => current === nextPanel ? null : nextPanel)
  }

  const commitDraft = (next: WorkspaceFilterSortDraft) => {
    draftRef.current = next
    setDraft(next)
    const nextFilters = validDraftFilters(next)
    onApply(nextFilters, nextFilters.length > 1 ? next.filterLogic : 'and', validDraftSorts(next))
  }

  const clearFilters = () => {
    const next = { ...draftRef.current, filters: [], filterLogic: 'and' as const }
    draftFieldsRef.current = []
    setDraftFields([])
    commitDraft(next)
  }

  const clearSorts = () => commitDraft({ ...draftRef.current, sorts: [] })

  const clearAllApplied = () => {
    onApply([], 'and', [])
    onClearGroup?.()
    const nextDraft = clearWorkspaceFilterSortDraft(draftRef.current)
    draftRef.current = nextDraft
    draftFieldsRef.current = []
    setDraft(nextDraft)
    setDraftFields([])
    setPanel(null)
    setSummaryOpen(false)
  }

  const addCondition = () => {
    const currentFields = draftFieldsRef.current
    if (!fields.length || currentFields.length >= 12) return
    const used = new Set(currentFields)
    const nextField = fields.find((field) => !used.has(field.field))?.field ?? fields[0]!.field
    const nextFields = [...currentFields, nextField]
    draftFieldsRef.current = nextFields
    setDraftFields(nextFields)
  }

  const updateField = (index: number, nextField: string) => {
    const currentFields = draftFieldsRef.current
    const currentField = currentFields[index] ?? ''
    const occurrence = currentField ? currentFields.slice(0, index + 1).filter((field) => field === currentField).length - 1 : 0
    const nextFields = currentFields.map((field, fieldIndex) => fieldIndex === index ? nextField : field)
    draftFieldsRef.current = nextFields
    setDraftFields(nextFields)
    if (!currentField) return
    commitDraft(removeWorkspaceFilterDraft(draftRef.current, currentField, occurrence))
  }

  const removeCondition = (index: number) => {
    const currentFields = draftFieldsRef.current
    const currentField = currentFields[index] ?? ''
    const occurrence = currentField ? currentFields.slice(0, index + 1).filter((field) => field === currentField).length - 1 : 0
    const nextFields = currentFields.filter((_, fieldIndex) => fieldIndex !== index)
    draftFieldsRef.current = nextFields
    setDraftFields(nextFields)
    if (currentField) commitDraft(removeWorkspaceFilterDraft(draftRef.current, currentField, occurrence))
  }

  const updateFilter = (field: string, occurrence: number, nextFilter: Omit<WorkspaceColumnFilter, 'field'>) => {
    commitDraft(updateWorkspaceFilterDraft(draftRef.current, field, nextFilter, occurrence))
  }

  const addSort = () => {
    const currentDraft = draftRef.current
    if (currentDraft.sorts.length >= 3 || !fields.length) return
    const used = new Set(currentDraft.sorts.map((rule) => rule.field))
    const field = fields.find((item) => !used.has(item.field))?.field ?? fields[0]!.field
    commitDraft({ ...currentDraft, sorts: [...currentDraft.sorts, { field, direction: 'asc' }] })
  }

  const updateSort = (index: number, patch: Partial<WorkspaceSortRule>) => {
    const currentDraft = draftRef.current
    commitDraft({ ...currentDraft, sorts: currentDraft.sorts.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) })
  }

  const moveSort = (index: number, direction: -1 | 1) => {
    const target = index + direction
    const currentDraft = draftRef.current
    if (target < 0 || target >= currentDraft.sorts.length) return
    const next = currentDraft.sorts.slice()
    const [item] = next.splice(index, 1)
    if (!item) return
    next.splice(target, 0, item)
    commitDraft({ ...currentDraft, sorts: next })
  }

  const removeSort = (index: number) => {
    const currentDraft = draftRef.current
    commitDraft({ ...currentDraft, sorts: currentDraft.sorts.filter((_, itemIndex) => itemIndex !== index) })
  }

  const filterPanel = interactionMode === 'multidimensional' && panel === 'filter' && (
    <section role="dialog" aria-label="设置筛选条件" data-workspace-filter-sort-panel data-workspace-filter-panel style={{ width: `min(${filterGeometry.width}px, calc(100vw - 24px))` }} className="absolute left-0 top-[calc(100%+6px)] z-[70] flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-[#d4e0df] bg-white text-left shadow-xl shadow-[#17352b]/15 outline-none" onPointerDown={(event) => event.stopPropagation()}>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#edf1f2] px-3 py-2.5">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#2a3c45]">设置筛选条件 <CircleHelp size={14} className="text-[#8a989d]" aria-label="筛选条件会应用到当前视图" /></h2>
        {filterCount > 0 && <button type="button" onClick={clearFilters} className="rounded px-1.5 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除</button>}
      </header>
      <div className="min-h-0 max-h-[min(360px,calc(100vh-120px))] overflow-y-auto px-3 py-2.5">
        <div className="flex items-center gap-1 text-[13px] text-[#52645c]">符合以下 <button type="button" aria-label="选择筛选条件关系" onClick={() => { const currentDraft = draftRef.current; commitDraft({ ...currentDraft, filterLogic: currentDraft.filterLogic === 'and' ? 'or' : 'and' }) }} className="inline-flex h-6 items-center gap-1 rounded border border-[#dce5e6] bg-white px-1.5 text-[13px] text-[#40525b] hover:border-[#9acabc]">{draft.filterLogic === 'and' ? '所有' : '任一'}<ChevronDown size={12} className="text-[#8a989d]" aria-hidden="true" /></button> 条件</div>
        <div className="mt-2 space-y-2">
          {draftFields.length === 0 && <div className="rounded-md border border-dashed border-[#dce5e6] px-3 py-4 text-center text-xs text-[#7c8b90]">暂未添加筛选条件</div>}
          {draftFields.map((field, index) => {
            const occurrence = field ? draftFields.slice(0, index + 1).filter((item) => item === field).length - 1 : 0
            const selectedFilter = field ? draft.filters.filter((item) => item.field === field)[occurrence] : undefined
            return <WorkspaceFilterConditionRow
              key={`${index}:${field}`}
              index={index}
              field={field}
              fields={fields}
              filterMeta={filterMeta}
              selectedFilter={selectedFilter}
              renderFilterEditor={renderFilterEditor}
              onFieldChange={(nextField) => updateField(index, nextField)}
              onFilter={(next) => { if (field) updateFilter(field, occurrence, next) }}
              onRemove={() => removeCondition(index)}
            />
          })}
        </div>
        <button type="button" onClick={addCondition} disabled={!fields.length || draftFields.length >= 12} className="mt-2 inline-flex h-7 items-center gap-1 rounded px-1 text-[13px] font-medium text-[#087f68] hover:bg-[#eef8f5] disabled:cursor-not-allowed disabled:opacity-40"><Plus size={13} aria-hidden="true" />添加条件</button>
      </div>
    </section>
  )

  const sortPanel = interactionMode === 'multidimensional' && panel === 'sort' && (
    <section role="dialog" aria-label="设置排序条件" data-workspace-sort-panel style={{ width: `min(${sortGeometry.width}px, calc(100vw - 24px))` }} className="absolute left-0 top-[calc(100%+6px)] z-[70] flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-[#d4e0df] bg-white text-left shadow-xl shadow-[#17352b]/15 outline-none" onPointerDown={(event) => event.stopPropagation()}>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#edf1f2] px-3 py-2.5">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#2a3c45]">设置排序条件 <CircleHelp size={14} className="text-[#8a989d]" aria-label="越靠前的排序条件优先级越高" /></h2>
        {sortCount > 0 && <button type="button" onClick={clearSorts} className="rounded px-1.5 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除</button>}
      </header>
      <div className="min-h-0 max-h-[min(300px,calc(100vh-120px))] overflow-y-auto px-3 py-2.5">
        {draft.sorts.length === 0 && <div className="rounded-md border border-dashed border-[#dce5e6] px-3 py-4 text-center text-xs text-[#7c8b90]">暂未设置排序，列表使用默认顺序</div>}
        <div className="space-y-2">
          {draft.sorts.map((rule, index) => <WorkspaceSortConditionRow
            key={`${index}:${rule.field}`}
            index={index}
            rule={rule}
            fields={fields}
            filterMeta={filterMeta}
            disabledFields={draft.sorts.filter((_, itemIndex) => itemIndex !== index).map((item) => item.field)}
            onFieldChange={(field) => updateSort(index, { field })}
            onDirectionChange={(direction) => updateSort(index, { direction })}
            onMove={(direction) => moveSort(index, direction)}
            onRemove={() => removeSort(index)}
            canMoveUp={index > 0}
            canMoveDown={index < draft.sorts.length - 1}
          />)}
        </div>
        <button type="button" onClick={addSort} disabled={!fields.length || draft.sorts.length >= 3} className="mt-2 inline-flex h-7 items-center gap-1 rounded px-1 text-[13px] font-medium text-[#087f68] hover:bg-[#eef8f5] disabled:cursor-not-allowed disabled:opacity-40"><Plus size={13} aria-hidden="true" />添加排序</button>
      </div>
    </section>
  )

  return (
    <div ref={rootRef} className={`relative flex min-w-0 items-center gap-1 ${className ?? ''}`}>
      {interactionMode === 'multidimensional' && <>
        <button ref={triggerRef} type="button" data-workspace-filter-sort-trigger data-workspace-filter-trigger aria-haspopup="dialog" aria-expanded={panel === 'filter'} onClick={() => openPanel('filter')} className={`inline-flex ${compact ? 'h-8 px-2' : 'h-9 px-2.5'} shrink-0 items-center gap-1.5 rounded-control border text-[13px] transition-colors ${panel === 'filter' || filterCount ? 'border-[#8fc8b9] bg-[#f4fcf8] text-[#087f68]' : 'border-border bg-surface text-muted hover:border-border-strong hover:text-brand'}`}>
          <Filter size={14} className="shrink-0" aria-hidden="true" /><span>筛选</span>{filterCount > 0 && <span data-workspace-filter-count className="rounded-full bg-[#087f68] px-1.5 text-[10px] font-semibold leading-4 text-white">{filterCount}</span>}
        </button>
        <button type="button" data-workspace-sort-trigger aria-haspopup="dialog" aria-expanded={panel === 'sort'} onClick={() => openPanel('sort')} className={`inline-flex ${compact ? 'h-8 px-2' : 'h-9 px-2.5'} shrink-0 items-center gap-1.5 rounded-control border text-[13px] transition-colors ${panel === 'sort' || sortCount ? 'border-[#8fc8b9] bg-[#f4fcf8] text-[#087f68]' : 'border-border bg-surface text-muted hover:border-border-strong hover:text-brand'}`}>
          <ArrowDownWideNarrow size={14} className="shrink-0" aria-hidden="true" /><span>排序</span>{sortCount > 0 && <span data-workspace-sort-count className="rounded-full bg-[#087f68] px-1.5 text-[10px] font-semibold leading-4 text-white">{sortCount}</span>}
        </button>
      </>}
      {onInteractionModeChange && <WorkspaceFilterModeSwitcher mode={interactionMode} onChange={onInteractionModeChange} compact={compact} />}
      {appliedItems.length > 0 && <div role="group" aria-label="已应用筛选和排序" data-workspace-filter-sort-summary className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
        {appliedItems.slice(0, 2).map((item) => <button key={item.key} data-condition-summary type="button" title={item.removeLabel} aria-label={item.removeLabel} onClick={item.remove} className="inline-flex h-6 min-w-0 max-w-[180px] items-center gap-1 rounded border border-[#cfe7df] bg-[#f4fcf8] px-1.5 text-[11px] text-[#087f68] hover:bg-[#e8f7f0]"><span className="min-w-0 truncate">{item.label}</span><X size={11} className="shrink-0" aria-hidden="true" /></button>)}
        {appliedItems.length > 2 && <button type="button" aria-label={`查看全部${appliedItems.length}项条件`} aria-haspopup="dialog" aria-expanded={summaryOpen} onClick={() => { setPanel(null); setSummaryOpen((current) => !current) }} className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded px-1 text-xs text-[#087f68] hover:bg-[#eef8f5]">更多 +{appliedItems.length - 2}<ChevronDown size={13} aria-hidden="true" /></button>}
        {summaryOpen && <section role="dialog" aria-label="已应用条件" className="absolute left-0 top-[calc(100%+6px)] z-[60] w-[min(380px,calc(100vw-16px))] rounded-lg border border-[#d4e0df] bg-white p-3 text-[#2a3c45] shadow-xl shadow-[#17352b]/15" onPointerDown={(event) => event.stopPropagation()}>
          <div className="mb-2 flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5 text-sm font-semibold"><ListFilter size={15} className="text-[#087f68]" />已应用条件 <span className="text-xs font-normal text-[#7c8b90]">共 {appliedItems.length} 项</span></span><button type="button" onClick={clearAllApplied} className="rounded px-2 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除全部</button></div>
          <div className="max-h-[min(300px,50vh)] space-y-1 overflow-y-auto">{appliedItems.map((item) => <div key={item.key} className="flex items-start gap-2 rounded bg-[#f8faf9] px-2 py-2"><span className="mt-0.5 shrink-0 rounded bg-white px-1 py-0.5 text-[11px] text-[#7c8b90]">{item.kind}</span><span className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-5 [overflow-wrap:anywhere]">{item.label}</span><button type="button" title={item.removeLabel} aria-label={item.removeLabel} onClick={item.remove} className="grid size-6 shrink-0 place-items-center rounded text-[#7c8b90] hover:bg-white hover:text-[#a94a36]"><X size={13} aria-hidden="true" /></button></div>)}</div>
        </section>}
      </div>}
      {filterPanel}
      {sortPanel}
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
