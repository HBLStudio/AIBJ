import { sanitizeDataWorkspaceDuplicateKeyFields } from '../../shared/data-workspace-duplicate'
import type { ReferenceColumnFilter } from './quote-detail-model'
import type { WorkspaceFilterLogic, WorkspaceSortRule } from './workspaceListModel'

export type DataWorkspaceSyncFilter = '' | 'pending' | 'failed'

export type DataWorkspaceViewState = {
  search: string
  searchScope?: string
  columnFilters: ReferenceColumnFilter[]
  filterLogic: WorkspaceFilterLogic
  sorts: WorkspaceSortRule[]
  /** @deprecated Kept for older saved views and API consumers. */
  sortField: string
  /** @deprecated Kept for older saved views and API consumers. */
  sortDirection: 'asc' | 'desc'
  groupField: string
  syncStatus: DataWorkspaceSyncFilter
  hiddenColumns: string[]
  columnOrder: string[]
  duplicateKeyFields: string[]
}

export type DataWorkspaceViewKind = 'table' | 'kanban'

export type DataWorkspaceNamedView = {
  id: string
  name: string
  kind: DataWorkspaceViewKind
  state: DataWorkspaceViewState
  sortOrder?: number
  isDefault?: boolean
  revision?: number
}

export type DataWorkspaceTableViews = {
  views: DataWorkspaceNamedView[]
  activeViewId: string
}

type TableViews = {
  views: DataWorkspaceNamedView[]
  activeViewId: string | null
  migrated?: boolean
}

export const DEFAULT_DATA_WORKSPACE_VIEW_NAME = '表格'

type Store = {
  navCollapsed: boolean
  changeLogCollapsed: boolean
  tables: Record<string, TableViews>
}

const STORAGE_KEY = 'aibj.dataWorkspace.v1'

export const emptyDataWorkspaceViewState = (): DataWorkspaceViewState => ({
  search: '',
  searchScope: '',
  columnFilters: [],
  filterLogic: 'and',
  sorts: [],
  sortField: '',
  sortDirection: 'asc',
  groupField: '',
  syncStatus: '',
  hiddenColumns: [],
  columnOrder: [],
  duplicateKeyFields: [],
})

function emptyStore(): Store {
  return { navCollapsed: false, changeLogCollapsed: true, tables: {} }
}

function asStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function parseSorts(value: unknown, legacyField: unknown, legacyDirection: unknown): WorkspaceSortRule[] {
  const source = Array.isArray(value)
    ? value
    : typeof legacyField === 'string' && legacyField.trim()
      ? [{ field: legacyField, direction: legacyDirection }]
      : []
  const seen = new Set<string>()
  return source.flatMap((item): WorkspaceSortRule[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const rule = item as Record<string, unknown>
    if (typeof rule.field !== 'string' || !rule.field.trim() || seen.has(rule.field)) return []
    seen.add(rule.field)
    return [{ field: rule.field, direction: rule.direction === 'asc' ? 'asc' : 'desc' }]
  }).slice(0, 3)
}

function parseViewState(value: unknown): DataWorkspaceViewState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const syncStatus = record.syncStatus === 'pending' || record.syncStatus === 'failed' ? record.syncStatus : ''
  const columnFilters = Array.isArray(record.columnFilters)
    ? record.columnFilters.filter((item): item is ReferenceColumnFilter => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return false
      const filter = item as Record<string, unknown>
      return typeof filter.field === 'string' && Array.isArray(filter.values)
    })
    : []
  const sorts = parseSorts(record.sorts, record.sortField, record.sortDirection)
  return {
    search: typeof record.search === 'string' ? record.search : '',
    searchScope: typeof record.searchScope === 'string' ? record.searchScope : '',
    columnFilters,
    filterLogic: record.filterLogic === 'or' ? 'or' : 'and',
    sorts,
    sortField: sorts[0]?.field ?? '',
    sortDirection: sorts[0]?.direction ?? 'asc',
    groupField: typeof record.groupField === 'string' ? record.groupField : '',
    syncStatus,
    hiddenColumns: asStringArray(record.hiddenColumns),
    columnOrder: asStringArray(record.columnOrder),
    duplicateKeyFields: sanitizeDataWorkspaceDuplicateKeyFields(asStringArray(record.duplicateKeyFields)),
  }
}

function parseStore(raw: string | null): Store {
  if (!raw) return emptyStore()
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyStore()
    const record = parsed as Record<string, unknown>
    const tables: Record<string, TableViews> = {}
    if (record.tables && typeof record.tables === 'object' && !Array.isArray(record.tables)) {
      for (const [category, value] of Object.entries(record.tables as Record<string, unknown>)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue
        const table = value as Record<string, unknown>
        const views = Array.isArray(table.views)
          ? table.views.flatMap((item) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return []
            const view = item as Record<string, unknown>
            if (typeof view.id !== 'string' || typeof view.name !== 'string') return []
            const state = parseViewState(view.state)
            return state ? [{
              id: view.id,
              name: view.name,
              kind: view.kind === 'kanban' ? 'kanban' as const : 'table' as const,
              state,
            }] : []
          })
          : []
        tables[category] = {
          views,
          activeViewId: typeof table.activeViewId === 'string' ? table.activeViewId : null,
          migrated: table.migrated === true,
        }
      }
    }
    return {
      navCollapsed: record.navCollapsed === true,
      changeLogCollapsed: record.changeLogCollapsed !== false,
      tables,
    }
  } catch {
    return emptyStore()
  }
}

function readStore(): Store {
  try {
    return parseStore(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return emptyStore()
  }
}

function writeStore(store: Store) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Ignore quota / private-mode failures; in-memory state still works.
  }
}

export function readDataWorkspaceNavCollapsed() {
  return readStore().navCollapsed
}

export function writeDataWorkspaceNavCollapsed(navCollapsed: boolean) {
  writeStore({ ...readStore(), navCollapsed })
}

export function readDataWorkspaceChangeLogCollapsed() {
  return readStore().changeLogCollapsed
}

export function writeDataWorkspaceChangeLogCollapsed(changeLogCollapsed: boolean) {
  writeStore({ ...readStore(), changeLogCollapsed })
}

export function readDataWorkspaceTableViews(category: string): TableViews {
  return readStore().tables[category] ?? { views: [], activeViewId: null, migrated: false }
}

export function writeDataWorkspaceTableViews(category: string, next: TableViews) {
  const store = readStore()
  writeStore({ ...store, tables: { ...store.tables, [category]: next } })
}

export function orderedDataWorkspaceColumns(columns: string[], columnOrder: string[]) {
  return [
    ...columnOrder.filter((column) => columns.includes(column)),
    ...columns.filter((column) => !columnOrder.includes(column)),
  ]
}

export function visibleDataWorkspaceColumns(columns: string[], state: DataWorkspaceViewState) {
  const hidden = new Set(state.hiddenColumns)
  return orderedDataWorkspaceColumns(columns, state.columnOrder).filter((column) => !hidden.has(column))
}

export function reorderDataWorkspaceColumn(columnOrder: string[], source: string, target: string, after: boolean) {
  if (source === target) return columnOrder
  const next = columnOrder.filter((id) => id !== source)
  const targetIndex = next.indexOf(target)
  if (targetIndex < 0) return columnOrder
  next.splice(targetIndex + (after ? 1 : 0), 0, source)
  return next
}

export function dataWorkspaceViewStatesEqual(left: DataWorkspaceViewState, right: DataWorkspaceViewState) {
  return JSON.stringify(cloneDataWorkspaceViewState(left)) === JSON.stringify(cloneDataWorkspaceViewState(right))
}

export function cloneDataWorkspaceViewState(state: DataWorkspaceViewState): DataWorkspaceViewState {
  const sorts = state.sorts?.length
    ? state.sorts
    : state.sortField
      ? [{ field: state.sortField, direction: state.sortDirection }]
      : []
  return {
    search: state.search,
    searchScope: state.searchScope ?? '',
    columnFilters: state.columnFilters.map((filter) => ({
      field: filter.field,
      values: [...filter.values],
      ...(filter.empty ? { empty: filter.empty } : {}),
      ...(filter.operator ? { operator: filter.operator } : {}),
    })),
    filterLogic: state.filterLogic === 'or' ? 'or' : 'and',
    sorts: sorts.map((rule) => ({ ...rule })),
    sortField: sorts[0]?.field ?? '',
    sortDirection: sorts[0]?.direction ?? 'asc',
    groupField: state.groupField,
    syncStatus: state.syncStatus,
    hiddenColumns: [...state.hiddenColumns],
    columnOrder: [...state.columnOrder],
    duplicateKeyFields: [...state.duplicateKeyFields],
  }
}

export function createDataWorkspaceView(
  name: string,
  state: DataWorkspaceViewState = emptyDataWorkspaceViewState(),
  kind: DataWorkspaceViewKind = 'table',
): DataWorkspaceNamedView {
  return { id: crypto.randomUUID(), name, kind, state: cloneDataWorkspaceViewState(state) }
}

export function uniqueDataWorkspaceViewName(existing: string[], preferred: string) {
  const names = new Set(existing)
  if (!names.has(preferred)) return preferred
  let index = 2
  while (names.has(`${preferred} ${index}`)) index += 1
  return `${preferred} ${index}`
}

export function ensureDataWorkspaceTableViews(stored: TableViews): DataWorkspaceTableViews {
  if (stored.views.length === 0) {
    const view = createDataWorkspaceView(DEFAULT_DATA_WORKSPACE_VIEW_NAME)
    return { views: [view], activeViewId: view.id }
  }
  const views = stored.views.map((item) => ({
    ...item,
    kind: item.kind === 'kanban' ? 'kanban' as const : 'table' as const,
  }))
  const active = views.find((item) => item.id === stored.activeViewId)
  if (active) return { views, activeViewId: active.id }
  const fallback = createDataWorkspaceView(uniqueDataWorkspaceViewName(views.map((item) => item.name), DEFAULT_DATA_WORKSPACE_VIEW_NAME))
  return { views: [fallback, ...views], activeViewId: fallback.id }
}
