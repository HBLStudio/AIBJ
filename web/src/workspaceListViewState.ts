import { useEffect, useRef, type UIEvent } from 'react'
import { WORKSPACE_MAX_PAGE_SIZE } from '../../shared/workspace-pagination'
import {
  WORKSPACE_PAGE_SIZES,
  workspaceListSearchParams,
  type WorkspaceColumnFilter,
  type WorkspaceFilterLogic,
  type WorkspaceSortRule,
} from './workspaceListModel'

export type WorkspaceListViewKey = 'quotation' | 'labor' | 'contract' | 'production'

export type WorkspaceListViewState = {
  page: number
  pageSize: number
  query: string
  searchScope?: string
  status: string
  category?: string
  scope?: string
  filters: WorkspaceColumnFilter[]
  filterLogic?: WorkspaceFilterLogic
  sorts?: WorkspaceSortRule[]
  /** @deprecated Use sorts. Kept for older consumers and saved-state tests. */
  sort: WorkspaceSortRule | null
  scrollLeft: number
  scrollTop: number
  selectedIds: string[]
}

const STORAGE_PREFIX = 'aibj.workspace-list-view.v1.'
const LIST_SEARCH_KEYS = ['page', 'pageSize', 'query', 'searchScope', 'status', 'category', 'scope', 'columnFilters', 'columnFilterLogic', 'sortRules', 'sortField', 'sortDirection'] as const
const memoryStore = new Map<string, string>()

export function emptyWorkspaceListView(defaults?: Partial<Pick<WorkspaceListViewState, 'status' | 'pageSize'>>): WorkspaceListViewState {
  const pageSize = defaults?.pageSize && (WORKSPACE_PAGE_SIZES as readonly number[]).includes(defaults.pageSize) ? defaults.pageSize : 10
  return {
    page: 1,
    pageSize,
    query: '',
    status: defaults?.status ?? '',
    category: '',
    filters: [],
    filterLogic: 'and',
    sorts: [],
    sort: null,
    scrollLeft: 0,
    scrollTop: 0,
    selectedIds: [],
  }
}

export function parseWorkspaceColumnFilters(raw: unknown): WorkspaceColumnFilter[] {
  if (!Array.isArray(raw)) return []
  const filters: WorkspaceColumnFilter[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const record = item as Record<string, unknown>
    if (typeof record.field !== 'string' || !record.field.trim()) continue
    const values = Array.isArray(record.values) ? record.values.filter((value): value is string => typeof value === 'string') : []
    const secondaryValues = Array.isArray(record.secondaryValues)
      ? record.secondaryValues.filter((value): value is string => typeof value === 'string')
      : undefined
    const empty = record.empty === 'empty' || record.empty === 'not_empty' ? record.empty : undefined
    const operator = typeof record.operator === 'string' ? record.operator as WorkspaceColumnFilter['operator'] : undefined
    filters.push({
      field: record.field,
      values,
      ...(secondaryValues?.length ? { secondaryValues } : {}),
      ...(empty ? { empty } : {}),
      ...(operator ? { operator } : {}),
    })
  }
  return filters
}

function parsePositiveInt(value: unknown, fallback: number, max = 10_000) {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isInteger(parsed) || parsed < 1) return fallback
  return Math.min(parsed, max)
}

function parsePageSize(value: unknown, fallback: number) {
  const parsed = parsePositiveInt(value, fallback, WORKSPACE_MAX_PAGE_SIZE)
  return (WORKSPACE_PAGE_SIZES as readonly number[]).includes(parsed) ? parsed : fallback
}

function parseSort(field: unknown, direction: unknown): WorkspaceSortRule | null {
  if (typeof field !== 'string' || !field.trim()) return null
  return { field, direction: direction === 'desc' ? 'desc' : 'asc' }
}

function parseSorts(raw: unknown): WorkspaceSortRule[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return raw.flatMap((item): WorkspaceSortRule[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const record = item as Record<string, unknown>
    const sort = parseSort(record.field, record.direction)
    if (!sort || seen.has(sort.field)) return []
    seen.add(sort.field)
    return [sort]
  }).slice(0, 3)
}

function parseScroll(value: unknown) {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isFinite(parsed) || parsed < 0) return 0
  return Math.min(Math.round(parsed), 100_000)
}

const MAX_STORED_SELECTED_IDS = 1000

export function parseWorkspaceSelectedIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const ids: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
    if (ids.length >= MAX_STORED_SELECTED_IDS) break
  }
  return ids
}

export function handleWorkspaceSelectCellClick(
  event: { stopPropagation: () => void; target: unknown },
  toggle: () => void,
) {
  event.stopPropagation()
  if (typeof HTMLInputElement !== 'undefined' && event.target instanceof HTMLInputElement) return
  toggle()
}

export function shouldToggleWorkspaceRowOnActivate(selectOnlyFromCheckboxColumn: boolean) {
  return !selectOnlyFromCheckboxColumn
}

const INTERACTIVE_ROW_CLICK_SELECTOR = 'button, a, input, textarea, select, [role="dialog"], .ui-overlay'

export function isWorkspaceRowInteractiveTarget(target: unknown) {
  return typeof Element !== 'undefined' && target instanceof Element && target.closest(INTERACTIVE_ROW_CLICK_SELECTOR) != null
}

export function handleWorkspaceRowClick(
  event: { detail?: number; target?: unknown },
  handlers: { onOpen: () => void; onToggle: () => void },
  selectOnlyFromCheckboxColumn: boolean,
) {
  if (isWorkspaceRowInteractiveTarget(event.target)) return
  if (!shouldToggleWorkspaceRowOnActivate(selectOnlyFromCheckboxColumn)) {
    handlers.onOpen()
    return
  }
  if ((event.detail ?? 1) > 1) return
  handlers.onToggle()
}

export function handleWorkspaceRowDoubleClick(
  selectOnlyFromCheckboxColumn: boolean,
  onOpen: () => void,
) {
  if (!shouldToggleWorkspaceRowOnActivate(selectOnlyFromCheckboxColumn)) return
  onOpen()
}

export function workspaceListFillClasses(pageVerticalScroll: boolean) {
  return {
    root: pageVerticalScroll ? undefined : 'flex h-full min-h-0 flex-1 flex-col overflow-hidden',
    stats: pageVerticalScroll ? 'workspace-stats' : 'workspace-stats shrink-0',
    section: pageVerticalScroll ? 'mt-2 min-w-0' : 'mt-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
    tableCard: pageVerticalScroll
      ? 'flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card'
      : 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card',
  }
}

export function isFocusableWorkspaceDataRow(row: Element): row is HTMLTableRowElement {
  return row instanceof HTMLTableRowElement && row.getAttribute('aria-hidden') !== 'true' && row.tabIndex >= 0
}

export function focusAdjacentWorkspaceRow(row: HTMLElement, direction: -1 | 1) {
  const tbody = row.parentElement
  if (!tbody) return
  const rows = [...tbody.children].filter(isFocusableWorkspaceDataRow)
  const index = rows.indexOf(row as HTMLTableRowElement)
  if (index < 0) return
  rows[index + direction]?.focus()
}

export function handleWorkspaceRowKeyDown(
  event: { key: string; target: unknown; currentTarget: unknown; preventDefault: () => void },
  handlers: { onOpen: () => void; onActivate: () => void; onMove?: (direction: -1 | 1) => void },
) {
  if (event.target !== event.currentTarget) return
  if (event.key === 'Enter') {
    event.preventDefault()
    handlers.onOpen()
    return
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    handlers.onMove?.(event.key === 'ArrowUp' ? -1 : 1)
    return
  }
  if (event.key !== ' ') return
  event.preventDefault()
  handlers.onActivate()
}

export function parseWorkspaceListViewState(raw: unknown, fallback: WorkspaceListViewState): WorkspaceListViewState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
  const record = raw as Record<string, unknown>
  const fallbackSorts = fallback.sorts ?? (fallback.sort ? [fallback.sort] : [])
  const sorts = 'sorts' in record
    ? parseSorts(record.sorts)
    : 'sort' in record
      ? parseSorts([record.sort])
      : fallbackSorts
  return {
    page: parsePositiveInt(record.page, fallback.page),
    pageSize: parsePageSize(record.pageSize, fallback.pageSize),
    query: typeof record.query === 'string' ? record.query : fallback.query,
    ...(typeof record.searchScope === 'string' && record.searchScope.trim() && record.searchScope !== 'all'
      ? { searchScope: record.searchScope.trim() }
      : fallback.searchScope && fallback.searchScope !== 'all'
        ? { searchScope: fallback.searchScope }
        : {}),
    status: typeof record.status === 'string' ? record.status : fallback.status,
    category: typeof record.category === 'string' ? record.category : fallback.category,
    ...(typeof record.scope === 'string' ? { scope: record.scope === 'test' ? 'test' : '' } : fallback.scope !== undefined ? { scope: fallback.scope } : {}),
    filters: Array.isArray(record.filters) ? parseWorkspaceColumnFilters(record.filters) : fallback.filters,
    filterLogic: record.filterLogic === 'or' ? 'or' : record.filterLogic === 'and' ? 'and' : fallback.filterLogic ?? 'and',
    sorts,
    sort: sorts[0] ?? null,
    scrollLeft: parseScroll(record.scrollLeft),
    scrollTop: parseScroll(record.scrollTop),
    selectedIds: 'selectedIds' in record ? parseWorkspaceSelectedIds(record.selectedIds) : fallback.selectedIds,
  }
}

export function parseWorkspaceListViewSearch(search: string, fallback: WorkspaceListViewState): WorkspaceListViewState {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  let filters = fallback.filters
  const rawFilters = params.get('columnFilters')
  if (rawFilters != null) {
    try {
      filters = parseWorkspaceColumnFilters(JSON.parse(rawFilters) as unknown)
    } catch {
      filters = fallback.filters
    }
  }
  const fallbackSorts = fallback.sorts ?? (fallback.sort ? [fallback.sort] : [])
  const sorts = params.has('sortRules')
    ? (() => {
      try { return parseSorts(JSON.parse(params.get('sortRules') ?? '[]') as unknown) } catch { return fallbackSorts }
    })()
    : params.has('sortField')
      ? parseSorts([parseSort(params.get('sortField'), params.get('sortDirection'))])
      : fallbackSorts
  return {
    page: parsePositiveInt(params.get('page'), fallback.page),
    pageSize: parsePageSize(params.get('pageSize'), fallback.pageSize),
    query: params.has('query') ? (params.get('query') ?? '') : fallback.query,
    ...(params.has('searchScope')
      ? (() => {
        const nextScope = (params.get('searchScope') ?? '').trim()
        return nextScope && nextScope !== 'all' ? { searchScope: nextScope } : {}
      })()
      : fallback.searchScope && fallback.searchScope !== 'all'
        ? { searchScope: fallback.searchScope }
        : {}),
    status: params.has('status') ? (params.get('status') ?? '') : fallback.status,
    category: params.has('category') ? (params.get('category') ?? '') : fallback.category,
    ...(params.has('scope') || fallback.scope !== undefined ? { scope: params.get('scope') === 'test' ? 'test' : '' } : {}),
    filters,
    filterLogic: params.get('columnFilterLogic') === 'or' ? 'or' : params.get('columnFilterLogic') === 'and' ? 'and' : fallback.filterLogic ?? 'and',
    sorts,
    sort: sorts[0] ?? null,
    scrollLeft: fallback.scrollLeft,
    scrollTop: fallback.scrollTop,
    selectedIds: fallback.selectedIds,
  }
}

function storageKey(key: WorkspaceListViewKey) {
  return `${STORAGE_PREFIX}${key}`
}

function readStorage(key: string): string | null {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const value = sessionStorage.getItem(key)
      if (value != null) return value
    }
  } catch {
    /* sessionStorage may be disabled */
  }
  return memoryStore.get(key) ?? null
}

function writeStorage(key: string, value: string) {
  memoryStore.set(key, value)
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, value)
  } catch {
    /* keep the in-memory copy so SPA navigation still restores */
  }
}

export function readWorkspaceListView(key: WorkspaceListViewKey, fallback: WorkspaceListViewState): WorkspaceListViewState {
  const raw = readStorage(storageKey(key))
  if (!raw) return fallback
  try {
    return persistableWorkspaceListView(key, parseWorkspaceListViewState(JSON.parse(raw) as unknown, fallback))
  } catch {
    return fallback
  }
}

function persistableWorkspaceListView(key: WorkspaceListViewKey, state: WorkspaceListViewState): WorkspaceListViewState {
  if (key !== 'production') return state
  const rest = { ...state }
  delete rest.searchScope
  return { ...rest, query: '', filters: [], filterLogic: 'and', sorts: [], sort: null, page: 1, selectedIds: [], scrollTop: 0 }
}

export function writeWorkspaceListView(key: WorkspaceListViewKey, state: WorkspaceListViewState) {
  writeStorage(storageKey(key), JSON.stringify(persistableWorkspaceListView(key, state)))
}

export function resolveWorkspaceListView(key: WorkspaceListViewKey, search: string, fallback: WorkspaceListViewState, canViewTestRecords = false): WorkspaceListViewState {
  const stored = readWorkspaceListView(key, fallback)
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const next = LIST_SEARCH_KEYS.some((name) => params.has(name)) ? parseWorkspaceListViewSearch(search, stored) : stored
  if (next.scope === 'test' && !canViewTestRecords) return { ...next, scope: '', page: 1, selectedIds: [] }
  return (next.scope || '') !== (stored.scope || '') ? { ...next, selectedIds: [] } : next
}

export function workspaceListViewReturnTo(pathname: string, state: Pick<WorkspaceListViewState, 'page' | 'pageSize' | 'query' | 'searchScope' | 'status' | 'category' | 'scope' | 'filters' | 'filterLogic' | 'sorts' | 'sort'>): string {
  const query = workspaceListSearchParams({
    page: state.page,
    pageSize: state.pageSize,
    query: state.query,
    searchScope: state.searchScope,
    status: state.status,
    category: state.category,
    scope: state.scope,
    filters: state.filters,
    filterLogic: state.filterLogic ?? 'and',
    sorts: state.sorts ?? (state.sort ? [state.sort] : []),
  }).toString()
  return query ? `${pathname}?${query}` : pathname
}

export function clearWorkspaceListViewStore() {
  memoryStore.clear()
  try {
    if (typeof sessionStorage === 'undefined') return
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(STORAGE_PREFIX)) sessionStorage.removeItem(key)
    }
  } catch {
    /* ignore */
  }
}

export function workspaceListFilterKey(view: Pick<WorkspaceListViewState, 'query' | 'searchScope' | 'status' | 'category' | 'scope' | 'filters' | 'filterLogic' | 'sorts' | 'sort' | 'pageSize'>) {
  return JSON.stringify({
    query: view.query,
    ...(view.searchScope && view.searchScope !== 'all' ? { searchScope: view.searchScope } : {}),
    status: view.status,
    category: view.category,
    ...(view.scope ? { scope: view.scope } : {}),
    filters: view.filters,
    filterLogic: view.filterLogic ?? 'and',
    sorts: view.sorts ?? (view.sort ? [view.sort] : []),
    pageSize: view.pageSize,
  })
}

export function useResetPageWhenFiltersChange(
  view: Pick<WorkspaceListViewState, 'query' | 'searchScope' | 'status' | 'category' | 'scope' | 'filters' | 'filterLogic' | 'sorts' | 'sort' | 'pageSize'>,
  resetPage: () => void,
) {
  const filterKey = workspaceListFilterKey(view)
  const lastFilterKey = useRef(filterKey)
  useEffect(() => {
    if (lastFilterKey.current === filterKey) return
    lastFilterKey.current = filterKey
    resetPage()
  }, [filterKey, resetPage])
}

export function useWorkspaceListViewPersistence(
  key: WorkspaceListViewKey,
  view: Omit<WorkspaceListViewState, 'scrollLeft' | 'scrollTop'>,
  initialScroll: Pick<WorkspaceListViewState, 'scrollLeft' | 'scrollTop'>,
  ready: boolean,
  pageVerticalScroll = true,
) {
  const tableRef = useRef<HTMLDivElement>(null)
  const snapshotRef = useRef<WorkspaceListViewState>({ ...view, ...initialScroll })
  snapshotRef.current = {
    ...view,
    scrollLeft: snapshotRef.current.scrollLeft,
    scrollTop: snapshotRef.current.scrollTop,
  }
  const restoredScroll = useRef(false)

  const selectedIdsKey = view.selectedIds.join('\u0001')
  useEffect(() => {
    writeWorkspaceListView(key, snapshotRef.current)
  }, [key, selectedIdsKey, view.page, view.pageSize, view.query, view.searchScope, view.status, view.category, view.scope, view.filters, view.filterLogic, view.sorts])

  useEffect(() => {
    return () => {
      writeWorkspaceListView(key, snapshotRef.current)
    }
  }, [key])

  useEffect(() => {
    if (!ready || restoredScroll.current) return
    const table = tableRef.current
    if (!table) return
    restoredScroll.current = true
    const apply = () => {
      if (initialScroll.scrollLeft > 0) table.scrollLeft = initialScroll.scrollLeft
      if (initialScroll.scrollTop > 0) {
        if (pageVerticalScroll) window.scrollTo(0, initialScroll.scrollTop)
        else table.scrollTop = initialScroll.scrollTop
      }
    }
    apply()
    const frame = window.requestAnimationFrame(apply)
    return () => window.cancelAnimationFrame(frame)
  }, [ready, initialScroll.scrollLeft, initialScroll.scrollTop, pageVerticalScroll])

  useEffect(() => {
    if (!pageVerticalScroll) return
    const onWindowScroll = () => {
      snapshotRef.current = {
        ...snapshotRef.current,
        scrollTop: Math.max(0, window.scrollY),
      }
    }
    window.addEventListener('scroll', onWindowScroll, { passive: true })
    return () => window.removeEventListener('scroll', onWindowScroll)
  }, [pageVerticalScroll])

  const onTableScroll = (event: UIEvent<HTMLDivElement>) => {
    snapshotRef.current = {
      ...snapshotRef.current,
      scrollLeft: event.currentTarget.scrollLeft,
      scrollTop: pageVerticalScroll ? Math.max(0, window.scrollY) : Math.max(0, event.currentTarget.scrollTop),
    }
  }

  const persistNow = () => {
    const table = tableRef.current
    snapshotRef.current = {
      ...view,
      scrollLeft: table?.scrollLeft ?? snapshotRef.current.scrollLeft,
      scrollTop: pageVerticalScroll ? Math.max(0, window.scrollY) : Math.max(0, table?.scrollTop ?? snapshotRef.current.scrollTop),
    }
    writeWorkspaceListView(key, snapshotRef.current)
    return snapshotRef.current
  }

  return { tableRef, onTableScroll, persistNow }
}
