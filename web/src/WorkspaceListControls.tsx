import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { AlignLeft, ArrowDown, ArrowUp, CalendarDays, ChevronLeft, ChevronRight, CircleDot, Columns3, Eye, EyeOff, Filter, GripVertical, Hash, Image as ImageIcon, Pin, PinOff, RotateCcw, Search, UserRound, X } from 'lucide-react'
import { useWorkspaceSearch } from './useWorkspaceSearch'
import { FieldSelect } from './FieldSelect'
import { useFocusSearchOnFind } from './focusSearchShortcut'
import { WorkspaceHeaderCell } from './WorkspaceTableHead'
import { WorkspaceDisplayControls } from './WorkspaceDisplayControls'
import { WorkspaceListActionMenu } from './WorkspaceActionMenu'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'
import { QuoteListColumnFilterMenu, type QuoteListColumnFilter, type QuoteListColumnFilterField, type QuoteListColumnFilterMeta } from './QuoteListColumnFilter'
import {
  columnFilterMenuPosition,
  parseWorkspaceListPageInput,
  WORKSPACE_PAGE_SIZES,
  type WorkspaceColumnFilter,
  type WorkspaceColumnFilterMeta,
  type WorkspaceField,
} from './workspaceListModel'

export * from './workspaceListModel'
export { WorkspaceListConditions } from './WorkspaceListConditions'

export type WorkspaceHeaderFilterMenuArgs = {
  field: string
  meta: WorkspaceColumnFilterMeta | undefined
  selectedFilter: WorkspaceColumnFilter | undefined
  sortField: string
  style: { left: number; top: number; maxHeight?: number }
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
  onSort: (direction: 'asc' | 'desc' | null) => void
  onClose: () => void
}

export type WorkspaceHeaderFilterConfig = {
  meta: WorkspaceColumnFilterMeta | undefined
  selectedFilter: WorkspaceColumnFilter | undefined
  sortField: string
  sortDirection?: 'asc' | 'desc'
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
  onSort: (direction: 'asc' | 'desc' | null) => void
  renderMenu?: (args: WorkspaceHeaderFilterMenuArgs) => ReactNode
}

export function WorkspaceToolbar({
  placeholder,
  query,
  onQueryChange,
  searchScope,
  searchScopeOptions,
  onSearchScopeChange,
  onStatusChange,
  onReset,
  action,
  showRowHeight = true,
  commitSearchOnBlur = false,
  onboardingTarget,
  leading,
}: {
  placeholder: string
  query: string
  onQueryChange: (value: string) => void
  searchScope?: string
  searchScopeOptions?: readonly { value: string; label: string }[]
  onSearchScopeChange?: (value: string) => void
  status: string
  onStatusChange: (value: string) => void
  onReset?: () => void
  action?: ReactNode
  showRowHeight?: boolean
  commitSearchOnBlur?: boolean
  onboardingTarget?: string
  leading?: ReactNode
}) {
  const search = useWorkspaceSearch(query, onQueryChange)
  const searchRef = useRef<HTMLInputElement>(null)
  useFocusSearchOnFind(searchRef)
  const resetFilters = () => {
    search.clear()
    if (onSearchScopeChange && searchScope && searchScope !== 'all') onSearchScopeChange('all')
    if (onReset) onReset()
    else onStatusChange('all')
  }
  const hasScopePicker = Boolean(searchScopeOptions?.length && onSearchScopeChange)
  return (
    <div data-workspace-condition-toolbar={leading ? '' : undefined} className={leading ? 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1 min-[800px]:grid-cols-[minmax(312px,1fr)_minmax(120px,640px)_minmax(312px,1fr)]' : 'flex flex-col gap-2 py-1 md:flex-row md:flex-wrap md:items-center 2xl:flex-nowrap'}>
      {leading && <div className="col-span-2 min-w-0 min-[800px]:col-span-1">{leading}</div>}
      <div data-production-onboarding={onboardingTarget} className={`group/search flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-control border border-border bg-surface pr-2 text-muted transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-surface-hover ${hasScopePicker ? 'pl-1' : 'pl-2.5'}`}>
        {hasScopePicker && <>
          <FieldSelect
            ariaLabel="搜索范围"
            variant="search-scope"
            includeEmpty={false}
            value={searchScope || 'all'}
            options={searchScopeOptions!}
            onChange={(nextScope) => {
              onSearchScopeChange?.(nextScope)
              searchRef.current?.focus()
            }}
          />
          <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />
        </>}
        <Search size={15} aria-hidden="true" className="shrink-0" />
        <input ref={searchRef} value={search.draftQuery} autoComplete="off" aria-label="搜索" title="快捷键 Ctrl+F 定位搜索，Esc 清空或退出" onChange={(event) => search.setDraftQuery(event.target.value)} onBlur={() => { if (commitSearchOnBlur) search.flush() }} onCompositionStart={search.onCompositionStart} onCompositionEnd={(event) => search.onCompositionEnd(event.currentTarget.value)} onKeyDown={search.onKeyDown} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted" />
        {search.draftQuery ? (
          <button
            type="button"
            aria-label="清空搜索"
            title="清空搜索"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => { search.clear(); searchRef.current?.focus({ preventScroll: true }) }}
            className="grid size-6 shrink-0 place-items-center rounded text-muted transition-colors hover:bg-surface-muted hover:text-ink"
          >
            <X size={14} aria-hidden="true" />
          </button>
        ) : (
          <kbd aria-hidden="true" className="pointer-events-none hidden h-5 shrink-0 items-center rounded border border-border bg-surface-muted px-1.5 font-mono text-[11px] leading-none text-subtle transition-opacity group-focus-within/search:opacity-0 sm:inline-flex">Ctrl+F</kbd>
        )}
      </div>
      <div className={`flex shrink-0 items-center gap-2 ${leading ? 'min-[800px]:justify-self-end' : ''}`}>
        <WorkspaceDisplayControls showRowHeight={showRowHeight} />
        {action}
        <button type="button" aria-label="重置筛选" title="重置筛选" onMouseDown={(event) => event.preventDefault()} onClick={resetFilters} className="grid size-9 place-items-center rounded-control border border-border bg-surface text-muted transition-colors hover:border-border-strong hover:bg-brand-surface hover:text-brand active:scale-[0.97]">
          <RotateCcw size={15} />
        </button>
      </div>
    </div>
  )
}

export function WorkspaceBatchBar({ children, end, label, persistent }: { children: ReactNode; end?: ReactNode; label: string; persistent?: ReactNode }) {
  const menu = useWorkspaceActionMenu()
  if (menu) return <div data-workspace-batch-bar className="my-1 flex flex-wrap items-center gap-2">
    <WorkspaceListActionMenu label={label}>{children}{end}</WorkspaceListActionMenu>
    {persistent}
  </div>
  return (
    <div data-workspace-batch-bar className="mt-1 mb-1 flex flex-col gap-3 bg-transparent md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div data-workspace-action-bar className="flex flex-wrap items-center gap-2" aria-label={label}>{children}{persistent}</div>
      </div>
      {end}
    </div>
  )
}

export function columnFilterMenuStyle(rect: { left: number; bottom: number }, menuWidth = 292) {
  return columnFilterMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, menuWidth)
}

export function WorkspacePagination({
  page,
  pageSize,
  total,
  loading = false,
  error = null,
  separateFeedback = false,
  unavailable = false,
  disabled = false,
  onPageChange,
  onPageSizeChange,
}: {
  page: number
  pageSize: number
  total: number
  loading?: boolean
  error?: string | null
  separateFeedback?: boolean
  unavailable?: boolean
  disabled?: boolean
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
  const countAnnouncement = unavailable ? '记录数量待查询' : separateFeedback ? recordCount : loading
    ? total > 0 ? `正在刷新列表，以下为上次加载结果：${recordCount}` : '正在加载列表，记录数量暂不可用'
    : error
      ? total > 0 ? `刷新未完成，以下为上次加载结果：${recordCount}` : '列表加载失败，记录数量暂不可用'
      : recordCount
  const commitDraft = () => {
    if (disabled) return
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
      {!unavailable && total > 0 && <div data-workspace-pagination className={`${separateFeedback ? 'flex flex-wrap justify-between' : 'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]'} shrink-0 items-center gap-3 border-t border-[#edf1f2] px-4 py-1.5`}>
        <p className="min-w-0 text-xs text-[#607078]">{countAnnouncement}</p>
        <div className="flex items-center justify-center gap-2">
          <button type="button" aria-label="上一页" disabled={disabled || current === 1} onClick={() => onPageChange(Math.max(1, current - 1))} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#61727b] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={16} /></button>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#52645c]" role="group" aria-label={`第 ${current} / ${pageCount} 页`}>
            第
            <input
              aria-label="页码"
              disabled={disabled}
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
          <button type="button" aria-label="下一页" disabled={disabled || current === pageCount} onClick={() => onPageChange(Math.min(pageCount, current + 1))} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#61727b] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={16} /></button>
        </div>
        {onPageSizeChange ? (
          <label className="justify-self-end inline-flex items-center gap-1.5 text-xs text-[#607078]">
            每页
            <select disabled={disabled} aria-label="每页条数" value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))} className="h-8 rounded-md border border-[#dce5e6] bg-white px-2 text-xs text-[#52645c] outline-none focus:border-[#6fb9aa]">
              {WORKSPACE_PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
            条
          </label>
        ) : <span aria-hidden="true" />}
      </div>}
    </>
  )
}

export function WorkspaceColumnHeader({ field, onSelectColumn, headerFilter, className = 'sticky top-0 z-[3] bg-surface-muted', style, resizeHandle, fieldLabel, align, wrapLabel = false }: {
  field: WorkspaceField
  onSelectColumn?: (field: string) => void
  headerFilter?: WorkspaceHeaderFilterConfig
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
      {headerFilter && <WorkspaceHeaderFilterButton field={field.id} {...headerFilter} />}
    </div>
    {resizeHandle}
  </WorkspaceHeaderCell>
}

export function WorkspaceHeaderFilterButton({
  field,
  meta,
  selectedFilter,
  sortField,
  sortDirection,
  onFilter,
  onSort,
  renderMenu,
}: { field: string } & WorkspaceHeaderFilterConfig) {
  const [open, setOpen] = useState(false)
  const [style, setStyle] = useState<{ left: number; top: number; maxHeight?: number }>()
  const rootRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const hasFilter = Boolean(selectedFilter?.empty || selectedFilter?.values.length || selectedFilter?.secondaryValues?.length)

  useEffect(() => {
    if (!open) return
    const updatePosition = () => {
      const rect = buttonRef.current?.getBoundingClientRect()
      if (!rect) return
      setStyle(columnFilterMenuPosition(
        { left: rect.left, bottom: rect.bottom },
        { width: window.innerWidth, height: window.innerHeight },
        292,
      ))
    }
    const close = (event: PointerEvent) => {
      const target = event.target
      if (rootRef.current?.contains(target as Node)) return
      if (target instanceof Element && target.closest('[data-workspace-header-filter-menu]')) return
      setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      buttonRef.current?.focus({ preventScroll: true })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const menuArgs: WorkspaceHeaderFilterMenuArgs = {
    field,
    meta,
    selectedFilter,
    sortField,
    style: style ?? { left: 0, top: 0 },
    onFilter,
    onSort,
    onClose: () => setOpen(false),
  }
  const menu = renderMenu?.(menuArgs) ?? <WorkspaceColumnFilterMenu {...menuArgs} />

  return (
    <span ref={rootRef} className="relative inline-flex shrink-0" data-workspace-header-filter-trigger>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`打开${field}表头筛选和排序`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="筛选和排序"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => { event.stopPropagation(); setOpen((current) => !current) }}
        className={`grid size-5 place-items-center rounded text-[11px] transition-colors ${open || hasFilter || sortField === field ? 'text-[#087f68]' : 'text-[#7d8d92] hover:bg-[#eaf5f1] hover:text-[#087f68]'}`}
      >
        {sortField === field
          ? sortDirection === 'asc'
            ? <ArrowUp size={12} aria-hidden="true" />
            : <ArrowDown size={12} aria-hidden="true" />
          : <Filter size={12} aria-hidden="true" />}
      </button>
      {open && style && createPortal(<div data-workspace-header-filter-menu>{menu}</div>, document.body)}
    </span>
  )
}

export function WorkspaceFieldIcon({ field, size = 14 }: { field: WorkspaceField; size?: number }) {
  const Icon = field.icon ?? (field.type === 'image' ? ImageIcon : field.type === 'status' ? CircleDot : field.type === 'person' ? UserRound : field.type === 'number' ? Hash : field.type === 'time' ? CalendarDays : AlignLeft)
  return <Icon size={size} aria-hidden="true" />
}

export function WorkspaceFieldControls({ fields, columnOrder, visibleFieldIds, frozenFieldIds, lockedFieldIds, fieldClassName, onToggle, onToggleFrozen, onLocate, onReorder, onReset }: {
  fields: WorkspaceField[]
  fieldClassName?: (field: WorkspaceField) => string
  columnOrder: string[]
  visibleFieldIds: string[]
  frozenFieldIds?: string[]
  lockedFieldIds?: readonly string[]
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
  const triggerRef = useRef<HTMLButtonElement>(null)
  const visibleSet = useMemo(() => new Set(visibleFieldIds), [visibleFieldIds])
  const frozenSet = useMemo(() => new Set(frozenFieldIds ?? []), [frozenFieldIds])
  const lockedSet = useMemo(() => new Set(lockedFieldIds ?? []), [lockedFieldIds])
  const byId = useMemo(() => new Map(fields.map((field) => [field.id, field])), [fields])
  const filtered = columnOrder.filter((id) => !query.trim() || byId.get(id)?.label.includes(query.trim()))

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', escape) }
  }, [open])

  const moveWithKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, id: string) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const index = columnOrder.indexOf(id)
    const target = columnOrder[index + (event.key === 'ArrowUp' ? -1 : 1)]
    if (!target || lockedSet.has(id) || lockedSet.has(target)) return
    event.preventDefault()
    onReorder(id, target, event.key === 'ArrowDown')
  }

  return <div ref={rootRef} className="relative shrink-0">
    <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={`inline-flex h-9 items-center gap-1.5 rounded-control border bg-surface px-3 text-sm transition-colors ${open ? 'border-border-strong bg-brand-surface text-brand' : 'border-border text-text hover:border-border-strong hover:bg-brand-surface/60 hover:text-brand'}`}><Columns3 size={15} />字段配置</button>
    {open && <section role="dialog" aria-label="字段配置" className="ui-menu absolute right-0 top-[calc(100%+8px)] z-30 w-80 max-w-[calc(100vw-24px)] overflow-hidden rounded-lg border border-border bg-surface py-3 shadow-popover"><label className="mx-3 flex h-9 items-center gap-2 rounded-md border border-[#dce5e6] px-2 text-[#607078] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索字段" aria-label="搜索字段" className="min-w-0 flex-1 bg-transparent text-sm text-[#2a3c45] outline-none" /></label><div className="mt-2 max-h-[min(480px,calc(100vh-180px))] overflow-y-auto px-2">{filtered.map((id) => { const field = byId.get(id)!; const visible = visibleSet.has(id); const frozen = frozenSet.has(id); const locked = lockedSet.has(id); const onlyVisible = visible && visibleFieldIds.length === 1; const target = dropTarget?.id === id; return <div key={id} data-workspace-field={id} data-workspace-field-fixed={locked || undefined} onDragOver={(event) => { if (!dragged || dragged === id || locked) return; event.preventDefault(); setDropTarget({ id, after: event.clientY > event.currentTarget.getBoundingClientRect().top + event.currentTarget.getBoundingClientRect().height / 2 }) }} onDrop={(event) => { event.preventDefault(); if (!locked && dragged && dragged !== id) onReorder(dragged, id, dropTarget?.after ?? false); setDragged(null); setDropTarget(null) }} className={`relative flex h-10 items-center gap-2 rounded-md px-2 ${fieldClassName?.(field) ?? ''} ${visible ? 'text-[#40525b] hover:bg-[#f5f9f7]' : 'text-[#607078] hover:bg-[#fafafa]'}`}>{target && <span className={`pointer-events-none absolute ${dropTarget?.after ? '-bottom-px' : '-top-px'} left-2 right-2 z-10 h-0.5 rounded bg-[#087f68]`} />}<button type="button" draggable={!locked} disabled={locked} title={locked ? '状态固定在第一列并冻结' : `拖拽${field.label}调整顺序`} aria-label={locked ? '状态固定在第一列并冻结' : `调整${field.label}顺序；可用上下箭头移动`} onKeyDown={(event) => moveWithKeyboard(event, id)} onDragStart={() => setDragged(id)} onDragEnd={() => { setDragged(null); setDropTarget(null) }} className="grid size-7 shrink-0 cursor-grab place-items-center rounded text-[#8aa19a] hover:bg-[#eaf5f1] active:cursor-grabbing"><GripVertical size={16} /></button><WorkspaceFieldIcon field={field} size={16} />{onLocate ? <button type="button" aria-label={'定位' + field.label + '列'} title={'显示并定位' + field.label + '列'} onClick={() => { onLocate(id); setOpen(false) }} className="min-w-0 flex-1 truncate text-left text-sm hover:text-[#087f68] focus-visible:outline-2 focus-visible:outline-[#087f68]">{field.label}</button> : <span className="min-w-0 flex-1 truncate text-sm">{field.label}</span>}{onToggleFrozen && <button type="button" title={frozen ? "取消冻结" + field.label + "列" : "冻结" + field.label + "列"} aria-label={frozen ? "取消冻结" + field.label + "列" : "冻结" + field.label + "列"} aria-pressed={frozen} disabled={locked} onClick={() => onToggleFrozen(id)} className={frozen ? "grid size-7 place-items-center rounded text-[#087f68] hover:bg-[#eaf5f1]" : "grid size-7 place-items-center rounded text-[#61727b] hover:bg-[#eaf5f1] hover:text-[#087f68]"}>{frozen ? <Pin size={15} /> : <PinOff size={15} />}</button>}<button type="button" title={visible ? `隐藏${field.label}` : `显示${field.label}`} aria-label={`${visible ? '隐藏' : '显示'}${field.label}`} aria-pressed={visible} disabled={locked || onlyVisible} onClick={() => onToggle(id)} className="grid size-7 place-items-center rounded text-[#61727b] hover:bg-[#eaf5f1] hover:text-[#087f68] disabled:opacity-50">{visible ? <Eye size={15} /> : <EyeOff size={15} />}</button></div> })}</div><button type="button" onClick={onReset} className="mx-3 mt-2 inline-flex h-8 items-center gap-1 rounded px-1 text-sm font-medium text-[#087f68] hover:bg-[#eef8f5]"><RotateCcw size={14} />恢复默认</button></section>}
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
