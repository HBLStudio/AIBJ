import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { AlignLeft, CalendarDays, ChevronLeft, ChevronRight, CircleDot, Columns3, Eye, EyeOff, Filter, GripVertical, Hash, Image as ImageIcon, Pin, PinOff, RotateCcw, Search, UserRound, X } from 'lucide-react'
import { handleSearchInputEscape, useFocusSearchOnFind } from './focusSearchShortcut'
import { columnFilterValueLabel } from './QuoteListColumnFilter'
import { WorkspaceHeaderCell } from './WorkspaceTableHead'
import { WorkspaceDisplayControls } from './WorkspaceDisplayControls'
import { QuoteListColumnFilterMenu, type QuoteListColumnFilter, type QuoteListColumnFilterField, type QuoteListColumnFilterMeta } from './QuoteListColumnFilter'
import {
  columnFilterMenuPosition,
  parseWorkspaceListPageInput,
  workspaceSearchCommitDelayMs,
  WORKSPACE_PAGE_SIZES,
  type WorkspaceColumnFilter,
  type WorkspaceColumnFilterMeta,
  type WorkspaceField,
  type WorkspaceSort,
} from './workspaceListModel'

export * from './workspaceListModel'

export function WorkspaceToolbar({
  placeholder,
  query,
  onQueryChange,
  onStatusChange,
  onReset,
  action,
  showRowHeight = true,
  commitSearchOnBlur = false,
  onboardingTarget,
}: {
  placeholder: string
  query: string
  onQueryChange: (value: string) => void
  status: string
  onStatusChange: (value: string) => void
  onReset?: () => void
  action?: ReactNode
  showRowHeight?: boolean
  commitSearchOnBlur?: boolean
  onboardingTarget?: string
}) {
  const [draftQuery, setDraftQuery] = useState(query)
  const committedQuery = useRef(query)
  const searchRef = useRef<HTMLInputElement>(null)
  useFocusSearchOnFind(searchRef)
  useEffect(() => {
    if (committedQuery.current !== query) {
      committedQuery.current = query
      setDraftQuery(query)
      return
    }
    const delay = workspaceSearchCommitDelayMs(draftQuery, query)
    if (delay == null) return
    if (delay === 0) {
      onQueryChange(draftQuery.trim())
      return
    }
    const timer = window.setTimeout(() => onQueryChange(draftQuery), delay)
    return () => window.clearTimeout(timer)
  }, [draftQuery, onQueryChange, query])
  const resetFilters = () => {
    setDraftQuery('')
    onQueryChange('')
    if (onReset) onReset()
    else onStatusChange('all')
  }
  return (
    <div className="flex flex-col gap-2 py-1 md:flex-row md:flex-wrap md:items-center 2xl:flex-nowrap">
      <label data-production-onboarding={onboardingTarget} className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-control border border-border bg-surface px-3 text-muted transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-surface-hover">
        <Search size={16} />
        <input ref={searchRef} value={draftQuery} autoComplete="off" aria-label="搜索" onChange={(event) => setDraftQuery(event.target.value)} onBlur={() => { if (commitSearchOnBlur) onQueryChange(draftQuery.trim()) }} onKeyDown={(event) => handleSearchInputEscape(event, draftQuery, { onClear: () => { setDraftQuery(''); onQueryChange('') }, onBlur: () => event.currentTarget.blur() })} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted" />
      </label>
      <div className="flex shrink-0 items-center gap-2">
        <WorkspaceDisplayControls showRowHeight={showRowHeight} />
        {action}
        <button type="button" aria-label="重置筛选" title="重置筛选" onClick={resetFilters} className="grid size-10 place-items-center rounded-control border border-border bg-surface text-muted transition-colors hover:border-border-strong hover:bg-brand-surface hover:text-brand">
          <RotateCcw size={16} />
        </button>
      </div>
    </div>
  )
}

export function WorkspaceBatchBar({ children, end, label, selectedCount, selectionHint = '勾选记录后可批量操作；可用操作取决于记录状态和权限。' }: { children: ReactNode; end?: ReactNode; label: string; selectedCount?: number; selectionHint?: string }) {
  return (
    <div data-workspace-batch-bar className="mt-1 mb-1 flex flex-col gap-3 bg-transparent md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div data-workspace-action-bar className="flex flex-wrap items-center gap-2" aria-label={label}>{children}</div>
        {selectedCount === 0 && <p className="mt-1 text-xs leading-5 text-muted">{selectionHint}</p>}
      </div>
      {end}
    </div>
  )
}

export function columnFilterMenuStyle(rect: { left: number; bottom: number }, menuWidth = 292) {
  return columnFilterMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, menuWidth)
}

const appliedChipClass = 'inline-flex max-w-full min-w-0 items-center gap-1 rounded border border-[#b9d8cf] bg-[#eef8f5] px-2 py-1 text-[13px] text-[#087f68]'

function AppliedFilterSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <span className="shrink-0">{label}</span>
      {children}
    </span>
  )
}

export function WorkspaceAppliedFilters({
  filters,
  sort,
  group,
  fieldLabel,
  valueLabel,
  onRemoveFilter,
  onClearSort,
  onClearGroup,
  onClearAll,
}: {
  filters: WorkspaceColumnFilter[]
  sort: WorkspaceSort | null
  group?: string | null
  fieldLabel: (field: string) => string
  valueLabel?: (filter: WorkspaceColumnFilter) => string
  onRemoveFilter: (field: string) => void
  onClearSort: () => void
  onClearGroup?: () => void
  onClearAll: () => void
}) {
  if (!filters.length && !sort && !group) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-[#607078]" aria-label="已应用筛选和排序">
      {filters.length > 0 && (
        <AppliedFilterSection label="筛选：">
          {filters.map((filter) => {
            const filterLabel = `${fieldLabel(filter.field)}：${valueLabel ? valueLabel(filter) : columnFilterValueLabel(filter)}`
            return (
              <button key={filter.field} type="button" title={`清除${filterLabel}`} onClick={() => onRemoveFilter(filter.field)} className={appliedChipClass}>
                <span className="min-w-0 truncate">{filterLabel}</span>
                <X size={13} className="shrink-0" />
              </button>
            )
          })}
        </AppliedFilterSection>
      )}
      {sort && (
        <AppliedFilterSection label="排序：">
          <button type="button" title={`清除${fieldLabel(sort.field)}排序`} onClick={onClearSort} className={appliedChipClass}>
            {fieldLabel(sort.field)}：{sort.direction === 'asc' ? '升序' : '降序'}
            <X size={13} className="shrink-0" />
          </button>
        </AppliedFilterSection>
      )}
      {group && onClearGroup && (
        <AppliedFilterSection label="分组：">
          <button type="button" title={`清除${fieldLabel(group)}分组`} onClick={onClearGroup} className={appliedChipClass}>
            {fieldLabel(group)}
            <X size={13} className="shrink-0" />
          </button>
        </AppliedFilterSection>
      )}
      <button type="button" onClick={onClearAll} className="text-xs text-[#a45c2c] hover:text-[#8b3d29]">清除</button>
    </div>
  )
}

export function WorkspacePagination({
  page,
  pageSize,
  total,
  loading = false,
  error = null,
  onPageChange,
  onPageSizeChange,
}: {
  page: number
  pageSize: number
  total: number
  loading?: boolean
  error?: string | null
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(Math.max(1, page), pageCount)
  const [draft, setDraft] = useState(String(current))
  useEffect(() => { setDraft(String(current)) }, [current])
  const firstVisible = total > 0 ? (current - 1) * pageSize + 1 : 0
  const lastVisible = Math.min(current * pageSize, total)
  const recordCount = total > 0
    ? `显示 ${firstVisible}-${lastVisible} 条，共 ${total} 条`
    : '当前没有符合条件的记录'
  const countAnnouncement = loading
    ? total > 0 ? `正在刷新列表，以下为上次加载结果：${recordCount}` : '正在加载列表，记录数量暂不可用'
    : error
      ? total > 0 ? `刷新未完成，以下为上次加载结果：${recordCount}` : '列表加载失败，记录数量暂不可用'
      : recordCount
  const commitDraft = () => {
    const next = parseWorkspaceListPageInput(draft, pageCount)
    if (next == null) {
      setDraft(String(current))
      return
    }
    setDraft(String(next))
    if (next !== current) onPageChange(next)
  }
  return (
    <>
      <p className="sr-only" aria-live="polite" aria-atomic="true">{countAnnouncement}</p>
      {total > 0 && <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-t border-[#edf1f2] px-4 py-1.5">
        <p className="min-w-0 text-xs text-[#607078]">{countAnnouncement}</p>
        <div className="flex items-center justify-center gap-2">
          <button type="button" aria-label="上一页" disabled={current === 1} onClick={() => onPageChange(Math.max(1, current - 1))} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#61727b] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={16} /></button>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#52645c]" role="group" aria-label={`第 ${current} / ${pageCount} 页`}>
            第
            <input
              aria-label="页码"
              title="输入页码后回车跳转"
              inputMode="numeric"
              autoComplete="off"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={commitDraft}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                commitDraft()
                event.currentTarget.blur()
              }}
              style={{ width: `${Math.max(2, String(pageCount).length) + 1.25}ch` }}
              className="h-8 rounded-md border border-[#dce5e6] bg-white px-1 text-center text-xs font-medium tabular-nums text-[#52645c] outline-none focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]"
            />
            / {pageCount} 页
          </span>
          <button type="button" aria-label="下一页" disabled={current === pageCount} onClick={() => onPageChange(Math.min(pageCount, current + 1))} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#61727b] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={16} /></button>
        </div>
        {onPageSizeChange ? (
          <label className="justify-self-end inline-flex items-center gap-1.5 text-xs text-[#607078]">
            每页
            <select aria-label="每页条数" value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))} className="h-8 rounded-md border border-[#dce5e6] bg-white px-2 text-xs text-[#52645c] outline-none focus:border-[#6fb9aa]">
              {WORKSPACE_PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
            条
          </label>
        ) : <span aria-hidden="true" />}
      </div>}
    </>
  )
}

export function WorkspaceColumnHeader({ field, active, onOpenFilter, onSelectColumn, className = 'sticky top-0 z-[3] bg-surface-muted', style, resizeHandle, fieldLabel, align, wrapLabel = false }: {
  field: WorkspaceField
  active: boolean
  onOpenFilter: (event: ReactMouseEvent<HTMLButtonElement>, field: string) => void
  onSelectColumn?: (field: string) => void
  className?: string
  style?: { left?: number }
  resizeHandle?: ReactNode
  fieldLabel?: ReactNode
  align?: 'left' | 'center'
  wrapLabel?: boolean
}) {
  const startAligned = align ? align === 'left' : field.type === 'person' || field.id === 'productSupplier' || field.id === 'productionRequirements' || field.id === 'supplier'
  return <WorkspaceHeaderCell data-workspace-column={field.id} style={style} className={onSelectColumn ? `${className} cursor-pointer` : className} title={!fieldLabel && onSelectColumn ? `点击选择${field.label}列，按 Ctrl+C 复制` : undefined} align={startAligned ? 'left' : 'center'} wrap={wrapLabel} onClick={onSelectColumn ? () => onSelectColumn(field.id) : undefined}>
    <div className={`${wrapLabel ? 'flex w-full' : 'inline-flex'} items-center gap-[5px] ${resizeHandle ? 'max-w-full' : ''} ${startAligned ? 'justify-start' : 'justify-center'}`}>
      <span className="shrink-0 text-muted"><WorkspaceFieldIcon field={field} size={14} /></span>
      <span title={fieldLabel ? undefined : field.label} className={wrapLabel ? 'min-w-0 flex-1 whitespace-normal break-words text-center leading-tight' : resizeHandle ? 'min-w-0 truncate' : 'whitespace-nowrap'}>{fieldLabel ?? field.label}</span>
      <button type="button" data-quote-column-filter-trigger aria-label={`筛选${field.label}`} title={`筛选${field.label}`} onClick={(event) => { event.stopPropagation(); onOpenFilter(event, field.id) }} className={`grid size-7 shrink-0 place-items-center rounded ${active ? 'bg-brand-surface text-brand' : 'text-muted hover:bg-brand-surface hover:text-brand'}`}><Filter size={13} /></button>
    </div>
    {resizeHandle}
  </WorkspaceHeaderCell>
}

export function WorkspaceFieldIcon({ field, size = 14 }: { field: WorkspaceField; size?: number }) {
  const Icon = field.icon ?? (field.type === 'image' ? ImageIcon : field.type === 'status' ? CircleDot : field.type === 'person' ? UserRound : field.type === 'number' ? Hash : field.type === 'time' ? CalendarDays : AlignLeft)
  return <Icon size={size} aria-hidden="true" />
}

export function WorkspaceFieldControls({ fields, columnOrder, visibleFieldIds, frozenFieldIds, onToggle, onToggleFrozen, onLocate, onReorder, onReset }: {
  fields: WorkspaceField[]
  columnOrder: string[]
  visibleFieldIds: string[]
  frozenFieldIds?: string[]
  onToggle: (field: string) => void
  onToggleFrozen?: (field: string) => void
  onLocate?: (field: string) => void
  onReorder: (source: string, target: string, placeAfter: boolean) => void
  onReset: () => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const visibleSet = useMemo(() => new Set(visibleFieldIds), [visibleFieldIds])
  const frozenSet = useMemo(() => new Set(frozenFieldIds ?? []), [frozenFieldIds])
  const byId = useMemo(() => new Map(fields.map((field) => [field.id, field])), [fields])
  const filtered = columnOrder.filter((id) => !query.trim() || byId.get(id)?.label.includes(query.trim()))

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', escape) }
  }, [open])

  const moveWithKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, id: string) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const index = columnOrder.indexOf(id)
    const target = columnOrder[index + (event.key === 'ArrowUp' ? -1 : 1)]
    if (!target) return
    event.preventDefault()
    onReorder(id, target, event.key === 'ArrowDown')
  }

  return <div ref={rootRef} className="relative shrink-0">
    <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={`inline-flex h-9 items-center gap-1.5 rounded-md border bg-white px-3 text-sm ${open ? 'border-[#6fb9aa] text-[#087f68]' : 'border-[#dce5e6] text-[#52645c]'}`}><Columns3 size={15} />字段配置</button>
    {open && <section role="dialog" aria-label="字段配置" className="ui-menu absolute right-0 top-[calc(100%+8px)] z-30 w-80 overflow-hidden rounded-lg border border-[#d7e0df] bg-white py-3 shadow-xl shadow-[#17352b]/10"><label className="mx-3 flex h-9 items-center gap-2 rounded-md border border-[#dce5e6] px-2 text-[#607078] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索字段" aria-label="搜索字段" className="min-w-0 flex-1 bg-transparent text-sm text-[#2a3c45] outline-none" /></label><div className="mt-2 max-h-[min(480px,calc(100vh-180px))] overflow-y-auto px-2">{filtered.map((id) => { const field = byId.get(id)!; const visible = visibleSet.has(id); const frozen = frozenSet.has(id); const onlyVisible = visible && visibleFieldIds.length === 1; const target = dropTarget?.id === id; return <div key={id} onDragOver={(event) => { if (!dragged || dragged === id) return; event.preventDefault(); setDropTarget({ id, after: event.clientY > event.currentTarget.getBoundingClientRect().top + event.currentTarget.getBoundingClientRect().height / 2 }) }} onDrop={(event) => { event.preventDefault(); if (dragged && dragged !== id) onReorder(dragged, id, dropTarget?.after ?? false); setDragged(null); setDropTarget(null) }} className={`relative flex h-10 items-center gap-2 rounded-md px-2 ${visible ? 'text-[#40525b] hover:bg-[#f5f9f7]' : 'text-[#607078] hover:bg-[#fafafa]'}`}>{target && <span className={`pointer-events-none absolute ${dropTarget?.after ? '-bottom-px' : '-top-px'} left-2 right-2 z-10 h-0.5 rounded bg-[#087f68]`} />}<button type="button" draggable title={`拖拽${field.label}调整顺序`} aria-label={`调整${field.label}顺序；可用上下箭头移动`} onKeyDown={(event) => moveWithKeyboard(event, id)} onDragStart={() => setDragged(id)} onDragEnd={() => { setDragged(null); setDropTarget(null) }} className="grid size-7 shrink-0 cursor-grab place-items-center rounded text-[#8aa19a] hover:bg-[#eaf5f1] active:cursor-grabbing"><GripVertical size={16} /></button><WorkspaceFieldIcon field={field} size={16} />{onLocate ? <button type="button" aria-label={'定位' + field.label + '列'} title={'显示并定位' + field.label + '列'} onClick={() => { onLocate(id); setOpen(false) }} className="min-w-0 flex-1 truncate text-left text-sm hover:text-[#087f68] focus-visible:outline-2 focus-visible:outline-[#087f68]">{field.label}</button> : <span className="min-w-0 flex-1 truncate text-sm">{field.label}</span>}{onToggleFrozen && <button type="button" title={frozen ? "取消冻结" + field.label + "列" : "冻结" + field.label + "列"} aria-label={frozen ? "取消冻结" + field.label + "列" : "冻结" + field.label + "列"} aria-pressed={frozen} onClick={() => onToggleFrozen(id)} className={frozen ? "grid size-7 place-items-center rounded text-[#087f68] hover:bg-[#eaf5f1]" : "grid size-7 place-items-center rounded text-[#61727b] hover:bg-[#eaf5f1] hover:text-[#087f68]"}>{frozen ? <Pin size={15} /> : <PinOff size={15} />}</button>}<button type="button" title={visible ? `隐藏${field.label}` : `显示${field.label}`} aria-label={`${visible ? '隐藏' : '显示'}${field.label}`} aria-pressed={visible} disabled={onlyVisible} onClick={() => onToggle(id)} className="grid size-7 place-items-center rounded text-[#61727b] hover:bg-[#eaf5f1] hover:text-[#087f68] disabled:opacity-50">{visible ? <Eye size={15} /> : <EyeOff size={15} />}</button></div> })}</div><button type="button" onClick={onReset} className="mx-3 mt-2 inline-flex h-8 items-center gap-1 rounded px-1 text-sm font-medium text-[#087f68] hover:bg-[#eef8f5]"><RotateCcw size={14} />恢复默认</button></section>}
  </div>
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
  return <QuoteListColumnFilterMenu
    field={field as QuoteListColumnFilterField}
    meta={meta as QuoteListColumnFilterMeta | undefined}
    selectedFilter={selectedFilter as QuoteListColumnFilter | undefined}
    sortField={sortField}
    style={style}
    onFilter={onFilter}
    onSort={onSort}
    onClose={onClose}
  />
}
