import { ArrowDown, ArrowDownWideNarrow, ArrowUp, ChevronDown, Filter, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  QuoteListColumnFilterMenu,
  type QuoteListColumnFilter,
  type QuoteListColumnFilterMeta,
} from './QuoteListColumnFilter'
import type { WorkspaceColumnFilter, WorkspaceColumnFilterMeta, WorkspaceSort } from './workspaceListModel'
import {
  clearWorkspaceFilterSortDraft,
  createWorkspaceFilterSortDraft,
  removeWorkspaceFilterDraft,
  updateWorkspaceFilterDraft,
  workspaceFilterSortCount,
  type WorkspaceFilterSortDraft,
} from './workspaceFilterSort'

export type WorkspaceFilterFieldOption = {
  field: string
  label: string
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
  sort: WorkspaceSort | null
  group?: string | null
  filterMeta: Map<string, WorkspaceColumnFilterMeta>
  fieldLabel?: (field: string) => string
  valueLabel?: (filter: WorkspaceColumnFilter) => string
  onApply: (filters: WorkspaceColumnFilter[], sort: WorkspaceSort | null) => void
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

function replaceDraftField(draft: WorkspaceFilterSortDraft, currentField: string, nextField: string): WorkspaceFilterSortDraft {
  if (currentField === nextField) return draft
  return removeWorkspaceFilterDraft(draft, currentField)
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
  selectedFilter,
  meta,
  renderFilterEditor,
  onFieldChange,
  onFilter,
  onRemove,
}: {
  index: number
  field: string
  fields: WorkspaceFilterFieldOption[]
  selectedFilter: WorkspaceColumnFilter | undefined
  meta: WorkspaceColumnFilterMeta | undefined
  renderFilterEditor?: (args: WorkspaceFilterEditorArgs) => ReactNode
  onFieldChange: (nextField: string) => void
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
  onRemove: () => void
}) {
  const editor = field
    ? renderFilterEditor?.({ field, meta, selectedFilter, onFilter }) ?? (
      <WorkspaceFilterFieldEditor field={field} meta={meta} selectedFilter={selectedFilter} onFilter={onFilter} />
    )
    : <div className="rounded-md border border-dashed border-[#dce5e6] px-3 py-3 text-sm text-[#607078]">先选择要筛选的字段。</div>

  return (
    <div data-workspace-filter-row className="rounded-lg border border-[#e3ebea] bg-[#fbfcfc] p-2.5">
      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#eaf8f3] text-xs font-semibold text-[#087f68]">{index + 1}</span>
        <select
          aria-label={`第${index + 1}条筛选字段`}
          value={field}
          onChange={(event) => onFieldChange(event.target.value)}
          className="h-9 min-w-0 flex-1 rounded-md border border-[#dce5e6] bg-white px-2.5 text-sm text-[#2a3c45] outline-none focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]"
        >
          <option value="">选择字段</option>
          {fields.map((item) => <option key={item.field} value={item.field}>{item.label}</option>)}
        </select>
        <button type="button" aria-label={`删除第${index + 1}条筛选条件`} title="删除条件" onClick={onRemove} className="grid size-8 shrink-0 place-items-center rounded-md text-[#7c8b90] hover:bg-[#fff7f5] hover:text-[#a94a36]"><X size={15} /></button>
      </div>
      {field && <div className="mt-2.5">{editor}</div>}
    </div>
  )
}

export function WorkspaceFilterSortControl({
  fields,
  filters,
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
  const [draft, setDraft] = useState<WorkspaceFilterSortDraft>(() => createWorkspaceFilterSortDraft({ filters, sort }))
  const [draftFields, setDraftFields] = useState<string[]>(() => filters.map((filter) => filter.field))
  const appliedItems = [
    ...filters.map((filter) => ({
      key: `filter:${filter.field}`,
      kind: '筛选',
      label: `${fieldLabelFor(fields, filter.field, fieldLabel)}：${valueLabel(filter)}`,
      removeLabel: `清除${fieldLabelFor(fields, filter.field, fieldLabel)}：${valueLabel(filter)}`,
      remove: () => onApply(filters.filter((item) => item.field !== filter.field), sort),
    })),
    ...(sort ? [{
      key: 'sort',
      kind: '排序',
      label: `${fieldLabelFor(fields, sort.field, fieldLabel)}：${sort.direction === 'asc' ? '升序' : '降序'}`,
      removeLabel: `清除${fieldLabelFor(fields, sort.field, fieldLabel)}排序`,
      remove: () => onApply(filters, null),
    }] : []),
    ...(group && onClearGroup ? [{
      key: 'group',
      kind: '分组',
      label: `分组：${fieldLabelFor(fields, group, fieldLabel)}`,
      removeLabel: `清除${fieldLabelFor(fields, group, fieldLabel)}分组`,
      remove: onClearGroup,
    }] : []),
  ]
  const count = filters.length + (sort ? 1 : 0)
  const panelCount = workspaceFilterSortCount(draft)

  useEffect(() => {
    if (!summaryRef.current) return
    const observer = new ResizeObserver(([entry]) => setVisibleLimit(entry.contentRect.width >= 260 ? 2 : 1))
    observer.observe(summaryRef.current)
    return () => observer.disconnect()
  }, [appliedItems.length])

  useEffect(() => {
    if (!open) return
    setDraft(createWorkspaceFilterSortDraft({ filters, sort }))
    setDraftFields(filters.map((filter) => filter.field))
  }, [filters, open, sort])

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
    setDraft(createWorkspaceFilterSortDraft({ filters, sort }))
    setDraftFields(filters.map((filter) => filter.field))
    setConditionsOpen(false)
    setOpen((current) => !current)
  }

  const apply = () => {
    onApply(draft.filters.filter(filterHasValue), draft.sort)
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  const clearAll = () => {
    const cleared = clearWorkspaceFilterSortDraft(draft)
    setDraft(cleared)
    setDraftFields([])
    onApply([], null)
    onClearGroup?.()
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  const clearAllApplied = () => {
    onApply([], null)
    onClearGroup?.()
    setConditionsOpen(false)
    conditionsTriggerRef.current?.focus({ preventScroll: true })
  }

  const addCondition = () => {
    const used = new Set(draftFields.filter(Boolean))
    const next = fields.find((field) => !used.has(field.field))?.field ?? ''
    setDraftFields((current) => [...current, next])
  }

  const updateField = (index: number, nextField: string) => {
    const currentField = draftFields[index] ?? ''
    if (nextField && draftFields.some((field, fieldIndex) => fieldIndex !== index && field === nextField)) return
    setDraftFields((current) => current.map((field, fieldIndex) => fieldIndex === index ? nextField : field))
    setDraft((current) => replaceDraftField(current, currentField, nextField))
  }

  const removeRow = (index: number) => {
    const currentField = draftFields[index] ?? ''
    setDraftFields((current) => current.filter((_, fieldIndex) => fieldIndex !== index))
    setDraft((current) => currentField ? removeWorkspaceFilterDraft(current, currentField) : current)
  }

  const updateFilter = (field: string, next: Omit<WorkspaceColumnFilter, 'field'>) => {
    setDraft((current) => updateWorkspaceFilterDraft(current, field, next))
  }

  return (
    <div ref={rootRef} className={`relative flex w-full min-w-0 items-center gap-1.5 ${className ?? ''}`}>
      <button
        ref={triggerRef}
        type="button"
        data-workspace-filter-sort-trigger
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openPanel}
        className={`inline-flex ${compact ? 'h-9' : 'h-10'} min-w-0 shrink-0 items-center gap-1.5 rounded-control border px-2.5 text-[13px] transition-colors lg:w-[154px] ${open || count ? 'border-[#8fc8b9] bg-[#f4fcf8] text-[#087f68]' : 'border-border bg-surface text-muted hover:border-border-strong hover:text-brand'}`}
      >
        <Filter size={15} className="shrink-0" />
        <span className="truncate">筛选和排序</span>
        {count > 0 && <span data-workspace-filter-sort-count className="max-lg:hidden rounded-full bg-[#087f68] px-1.5 text-[11px] font-semibold leading-5 text-white">{count}</span>}
        <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <div ref={summaryRef} role="group" aria-label="已应用筛选和排序" data-workspace-filter-sort-summary className={`relative flex ${compact ? 'h-9' : 'h-10'} min-w-0 flex-1 items-center gap-1.5 overflow-hidden`}>
        {appliedItems.length === 0 ? <span className="min-w-0 truncate text-xs text-[#7c8b90]">暂无筛选或排序</span> : <>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            {appliedItems.slice(0, visibleLimit).map((item) => (
              <button
                key={item.key}
                data-condition-summary
                type="button"
                title={item.removeLabel}
                aria-label={item.removeLabel}
                onClick={item.remove}
                className="inline-flex h-7 min-w-[36px] flex-1 items-center gap-1 rounded border border-[#cfe7df] bg-[#f4fcf8] px-1.5 text-xs text-[#087f68] hover:bg-[#e8f7f0]"
              >
                {item.kind === '排序' && <ArrowDownWideNarrow size={12} className="shrink-0" aria-hidden="true" />}
                <span className="min-w-0 truncate">{item.label}</span>
                <X size={12} className="shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
          <button
            ref={conditionsTriggerRef}
            type="button"
            aria-label={`查看全部${appliedItems.length}项条件`}
            aria-haspopup="dialog"
            aria-expanded={conditionsOpen}
            onClick={() => { setOpen(false); setConditionsOpen((current) => !current) }}
            className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded px-1 text-xs text-[#087f68] hover:bg-[#eef8f5]"
          >
            {appliedItems.length > visibleLimit ? `更多 +${appliedItems.length - visibleLimit}` : `条件 ${appliedItems.length}`}
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        </>}
        {conditionsOpen && <section ref={conditionsPanelRef} role="dialog" tabIndex={-1} aria-label="筛选和排序条件" className="ui-menu absolute left-0 top-[calc(100%+8px)] z-[60] w-[min(420px,calc(100vw-48px))] rounded-lg border border-[#d4e0df] bg-white p-3 text-[#2a3c45] shadow-xl shadow-[#17352b]/15 outline-none" onPointerDown={(event) => event.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-medium">筛选和排序 <span className="text-xs font-normal text-[#7c8b90]">共 {appliedItems.length} 项</span></span>
          <button type="button" onClick={clearAllApplied} className="rounded px-2 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除全部</button>
        </div>
        <div className="max-h-[min(360px,50vh)] space-y-1 overflow-y-auto overscroll-contain">
          {appliedItems.map((item) => <div key={item.key} className="flex items-start gap-2 rounded bg-[#f8faf9] px-2 py-2">
            <span className="mt-0.5 shrink-0 rounded bg-white px-1 py-0.5 text-[11px] text-[#7c8b90]">{item.kind}</span>
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-6 [overflow-wrap:anywhere]">{item.label}</span>
            <button type="button" title={item.removeLabel} aria-label={item.removeLabel} onClick={item.remove} className="grid size-7 shrink-0 place-items-center rounded text-[#7c8b90] hover:bg-white hover:text-[#a94a36]"><X size={14} aria-hidden="true" /></button>
          </div>)}
        </div>
        </section>}
      </div>
      {open && (
        <section
          ref={panelRef}
          role="dialog"
          tabIndex={-1}
          aria-label="筛选和排序"
          data-workspace-filter-sort-panel
          className="ui-menu absolute left-0 top-[calc(100%+8px)] z-[70] flex w-[min(560px,calc(100vw-24px))] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-[#d4e0df] bg-white text-left shadow-xl shadow-[#17352b]/15 outline-none"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#edf1f2] px-3.5 py-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#2a3c45]">设置筛选和排序</h2>
              <p className="mt-0.5 text-xs text-[#7c8b90]">当前视图条件会在应用后生效</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="rounded-full bg-[#eef8f5] px-2 py-0.5 text-xs font-medium text-[#087f68]">{panelCount} 项条件</span>
              <button type="button" onClick={clearAll} className="rounded px-1.5 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除全部</button>
            </div>
          </div>
          <div className="min-h-0 max-h-[min(660px,calc(100vh-160px))] overflow-y-auto overscroll-contain px-3.5 py-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#607078]">筛选条件</h3>
              <button type="button" onClick={addCondition} disabled={!fields.length || draftFields.length >= fields.length} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs font-medium text-[#087f68] hover:bg-[#eef8f5] disabled:cursor-not-allowed disabled:opacity-40"><Plus size={14} />添加条件</button>
            </div>
            <div className="mt-2 space-y-2">
              {draftFields.length === 0 && <div className="rounded-md border border-dashed border-[#dce5e6] px-3 py-4 text-center text-xs text-[#7c8b90]">暂无筛选条件，可添加字段。</div>}
              {draftFields.map((field, index) => (
                <FilterRow
                  key={`${index}:${field}`}
                  index={index}
                  field={field}
                  fields={fields}
                  selectedFilter={field ? draft.filters.find((filter) => filter.field === field) : undefined}
                  meta={field ? filterMeta.get(field) : undefined}
                  renderFilterEditor={renderFilterEditor}
                  onFieldChange={(nextField) => updateField(index, nextField)}
                  onFilter={(next) => { if (field) updateFilter(field, next) }}
                  onRemove={() => removeRow(index)}
                />
              ))}
            </div>
            <div className="mt-4 border-t border-[#edf1f2] pt-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#607078]">排序</h3>
                {draft.sort && <button type="button" onClick={() => setDraft((current) => ({ ...current, sort: null }))} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-[#607078] hover:bg-[#f4f7f6]"><RotateCcw size={13} />清除排序</button>}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select
                  aria-label="排序字段"
                  value={draft.sort?.field ?? ''}
                  onChange={(event) => {
                    const nextField = event.target.value
                    setDraft((current) => ({ ...current, sort: nextField ? { field: nextField, direction: current.sort?.direction ?? 'asc' } : null }))
                  }}
                  className="h-9 min-w-[180px] flex-1 rounded-md border border-[#dce5e6] bg-white px-2.5 text-sm text-[#2a3c45] outline-none focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]"
                >
                  <option value="">不排序</option>
                  {fields.map((field) => <option key={field.field} value={field.field}>{field.label}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-1 rounded-md bg-[#f4f7f7] p-1" role="group" aria-label="排序方向">
                  <button type="button" aria-pressed={draft.sort?.direction === 'asc'} disabled={!draft.sort} onClick={() => setDraft((current) => current.sort ? { ...current, sort: { ...current.sort, direction: 'asc' } } : current)} className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs ${draft.sort?.direction === 'asc' ? 'bg-white font-medium text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/75'} disabled:cursor-not-allowed disabled:opacity-40`}><ArrowUp size={13} />升序</button>
                  <button type="button" aria-pressed={draft.sort?.direction === 'desc'} disabled={!draft.sort} onClick={() => setDraft((current) => current.sort ? { ...current, sort: { ...current.sort, direction: 'desc' } } : current)} className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs ${draft.sort?.direction === 'desc' ? 'bg-white font-medium text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/75'} disabled:cursor-not-allowed disabled:opacity-40`}><ArrowDown size={13} />降序</button>
                </div>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#edf1f2] bg-[#fbfcfc] px-3.5 py-2.5">
            <button type="button" onClick={() => { setOpen(false); triggerRef.current?.focus({ preventScroll: true }) }} className="h-8 rounded-md px-2.5 text-xs font-medium text-[#607078] hover:bg-[#f1f5f4]">取消</button>
            <button type="button" onClick={apply} className="h-8 rounded-md bg-[#087f68] px-3 text-xs font-semibold text-white hover:bg-[#076a57]">应用</button>
          </div>
        </section>
      )}
    </div>
  )
}
