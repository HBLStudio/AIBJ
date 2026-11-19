import {
  ArrowDownWideNarrow,
  ChevronDown,
  Filter,
  Plus,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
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
import type { WorkspaceFilterInteractionMode } from './workspaceFilterMode'
import {
  isWorkspaceFilterPopoverTarget,
  WorkspaceFilterPanel,
  WorkspaceFilterPopoverOwner,
} from './WorkspaceFilterPopover'

export type { WorkspaceFilterEditorArgs, WorkspaceFilterFieldOption } from './workspaceFilterTypes'

type WorkspaceFilterSortControlProps = {
  fields: WorkspaceFilterFieldOption[]
  filters: WorkspaceColumnFilter[]
  filterLogic?: WorkspaceFilterLogic
  sorts?: WorkspaceSortRule[]
  /** @deprecated Use filterLogic and sorts. */
  sort?: WorkspaceSortRule | null
  filterMeta: Map<string, WorkspaceColumnFilterMeta>
  onApply: (filters: WorkspaceColumnFilter[], filterLogic: WorkspaceFilterLogic, sorts: WorkspaceSortRule[]) => void
  renderFilterEditor?: (args: WorkspaceFilterEditorArgs) => ReactNode
  className?: string
  compact?: boolean
  interactionMode?: WorkspaceFilterInteractionMode
}

type PanelMode = 'filter' | 'sort' | null

function filterHasValue(filter: WorkspaceColumnFilter | undefined) {
  return Boolean(filter?.empty || filter?.values.length || filter?.secondaryValues?.length)
}

function validDraftFilters(draft: WorkspaceFilterSortDraft) {
  return draft.filters.filter(filterHasValue)
}

function validDraftSorts(draft: WorkspaceFilterSortDraft) {
  return draft.sorts.filter((rule) => rule.field)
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
  filterMeta,
  onApply,
  renderFilterEditor,
  className,
  compact = false,
  interactionMode = 'multidimensional',
}: WorkspaceFilterSortControlProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const sortTriggerRef = useRef<HTMLButtonElement>(null)
  const popoverOwner = useId()
  const [panel, setPanel] = useState<PanelMode>(null)
  const appliedSorts = useMemo(() => sorts ?? (sort ? [sort] : []), [sort, sorts])
  const [draft, setDraft] = useState<WorkspaceFilterSortDraft>(() => createWorkspaceFilterSortDraft({ filters, filterLogic, sorts: appliedSorts }))
  const [draftFields, setDraftFields] = useState<string[]>(() => createInitialFields(filters, fields))
  const draftRef = useRef(draft)
  const draftFieldsRef = useRef(draftFields)

  const filterCount = filters.length
  const sortCount = appliedSorts.length
  const filterGeometry = workspaceFilterPanelGeometry('filter')
  const sortGeometry = workspaceFilterPanelGeometry('sort')
  useEffect(() => {
    if (!panel) return
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node) && !isWorkspaceFilterPopoverTarget(event.target, popoverOwner)) {
        setPanel(null)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      setPanel(null)
      const trigger = panel === 'sort' ? sortTriggerRef : triggerRef
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', closeOnOutside, true)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside, true)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [panel, popoverOwner])

  useEffect(() => {
    if (interactionMode === 'header') {
      setPanel(null)
    }
  }, [interactionMode])

  const openPanel = (nextPanel: Exclude<PanelMode, null>) => {
    const nextDraft = createWorkspaceFilterSortDraft({ filters, filterLogic, sorts: appliedSorts })
    const nextFields = createInitialFields(filters, fields)
    draftRef.current = nextDraft
    draftFieldsRef.current = nextFields
    setDraft(nextDraft)
    setDraftFields(nextFields)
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
    <WorkspaceFilterPanel mode="filter" anchorRef={rootRef} width={filterGeometry.width} onClear={filterCount > 0 ? clearFilters : undefined}>
        <div className="flex items-center gap-1 text-[13px] text-[#52645c]">符合以下 <button type="button" aria-label="选择筛选条件关系" onClick={() => { const currentDraft = draftRef.current; commitDraft({ ...currentDraft, filterLogic: currentDraft.filterLogic === 'and' ? 'or' : 'and' }) }} className="inline-flex h-6 items-center gap-1 rounded border border-[#dce5e6] bg-white px-1.5 text-[13px] text-[#40525b] hover:border-[#9acabc]">{draft.filterLogic === 'and' ? '所有' : '任一'}<ChevronDown size={12} className="text-[#8a989d]" aria-hidden="true" /></button> 条件</div>
        <div className="mt-2 space-y-2">
          {draftFields.length === 0 && <div className="rounded-md border border-dashed border-[#dce5e6] px-3 py-4 text-center text-xs text-[#7c8b90]">暂未添加筛选条件</div>}
          {draftFields.map((field, index) => {
            const occurrence = field ? draftFields.slice(0, index + 1).filter((item) => item === field).length - 1 : 0
            const selectedFilter = field ? draft.filters.filter((item) => item.field === field)[occurrence] : undefined
            return <WorkspaceFilterConditionRow
              key={index}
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
    </WorkspaceFilterPanel>
  )

  const sortPanel = interactionMode === 'multidimensional' && panel === 'sort' && (
    <WorkspaceFilterPanel mode="sort" anchorRef={rootRef} width={sortGeometry.width} onClear={sortCount > 0 ? clearSorts : undefined}>
        {draft.sorts.length === 0 && <div className="rounded-md border border-dashed border-[#dce5e6] px-3 py-4 text-center text-xs text-[#7c8b90]">暂未设置排序，列表使用默认顺序</div>}
        <div className="space-y-2">
          {draft.sorts.map((rule, index) => <WorkspaceSortConditionRow
            key={index}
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
    </WorkspaceFilterPanel>
  )

  return (
    <WorkspaceFilterPopoverOwner value={popoverOwner}>
    <div ref={rootRef} data-workspace-filter-interaction-mode={interactionMode} className={`relative flex min-w-0 items-center gap-1 ${className ?? ''}`}>
      {interactionMode === 'multidimensional' && <>
        <button ref={triggerRef} type="button" data-workspace-filter-sort-trigger data-workspace-filter-trigger aria-haspopup="dialog" aria-expanded={panel === 'filter'} onClick={() => openPanel('filter')} className={`inline-flex ${compact ? 'h-8 px-2' : 'h-9 px-2.5'} shrink-0 items-center gap-1.5 rounded-control border text-[13px] transition-colors ${panel === 'filter' || filterCount ? 'border-[#8fc8b9] bg-[#f4fcf8] text-[#087f68]' : 'border-border bg-surface text-muted hover:border-border-strong hover:text-brand'}`}>
          <Filter size={14} className="shrink-0" aria-hidden="true" /><span>筛选</span>{filterCount > 0 && <span data-workspace-filter-count className="rounded-full bg-[#087f68] px-1.5 text-[10px] font-semibold leading-4 text-white">{filterCount}</span>}
        </button>
        <button ref={sortTriggerRef} type="button" data-workspace-sort-trigger aria-haspopup="dialog" aria-expanded={panel === 'sort'} onClick={() => openPanel('sort')} className={`inline-flex ${compact ? 'h-8 px-2' : 'h-9 px-2.5'} shrink-0 items-center gap-1.5 rounded-control border text-[13px] transition-colors ${panel === 'sort' || sortCount ? 'border-[#8fc8b9] bg-[#f4fcf8] text-[#087f68]' : 'border-border bg-surface text-muted hover:border-border-strong hover:text-brand'}`}>
          <ArrowDownWideNarrow size={14} className="shrink-0" aria-hidden="true" /><span>排序</span>{sortCount > 0 && <span data-workspace-sort-count className="rounded-full bg-[#087f68] px-1.5 text-[10px] font-semibold leading-4 text-white">{sortCount}</span>}
        </button>
      </>}
      {filterPanel}
      {sortPanel}
    </div>
    </WorkspaceFilterPopoverOwner>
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
