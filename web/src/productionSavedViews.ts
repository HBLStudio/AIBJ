import { isProductionView, type ProductionView } from '../../shared/production-order-workflow'
import { WORKSPACE_PAGE_SIZES } from '../../shared/workspace-pagination'
import { isProductionCategory, type ProductionCategory } from '../../shared/production-workspace-views'
import { parseWorkspaceColumnFilters } from './workspaceListViewState'
import type { WorkspaceColumnFilter, WorkspaceSort } from './WorkspaceListControls'
import type { WorkspaceFilterLogic, WorkspaceSortRule } from './workspaceListModel'
import { parseProductionListColumnPreferences } from './productionListColumnPreferences'
import { parseProductionColumnWidths } from './productionColumnWidths'
import { defaultProductionColumnOrder, normalizeProductionColumnFilters, productionFieldById } from './productionWorkspaceTypes'
import { normalizeWorkspaceSearchScope } from '../../shared/workspace-search'

export type ProductionViewState = {
  requiredColumnsVersion: 1
  order: string[]; visible: string[]; frozen: string[]; widths: Record<string, number>
  query: string; searchScope?: string; status: ProductionView; category: ProductionCategory | ''
  filters: WorkspaceColumnFilter[]; filterLogic: WorkspaceFilterLogic; sorts: WorkspaceSortRule[]; sort: WorkspaceSort | null; pageSize: number
}
export type ProductionSavedView = { id: string; name: string; state: ProductionViewState; sortOrder?: number; isDefault?: boolean }
export const productionSavedViewsKey = (unionId?: string | null) => 'aibj.production-saved-views.v1.' + encodeURIComponent(unionId || 'anonymous')

export function normalizeProductionView(raw: unknown): ProductionViewState {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const visible = Array.isArray(value.visible) ? value.visible.filter((id): id is string => typeof id === 'string') : defaultProductionColumnOrder
  const columns = parseProductionListColumnPreferences(JSON.stringify({ requiredColumnsVersion: value.requiredColumnsVersion, order: value.order, hidden: defaultProductionColumnOrder.filter((id) => !visible.includes(id)), frozen: value.frozen }))
  const legacySort = value.sort && typeof value.sort === 'object' ? value.sort as Record<string, unknown> : null
  const rawSorts = Array.isArray(value.sorts) ? value.sorts : legacySort ? [legacySort] : []
  const sorts = rawSorts.flatMap((item): WorkspaceSortRule[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const rule = item as Record<string, unknown>
    if (typeof rule.field !== 'string' || !(productionFieldById.has(rule.field) || rule.field === 'orderStatus')) return []
    if (rule.direction !== 'asc' && rule.direction !== 'desc') return []
    return [{ field: rule.field, direction: rule.direction }]
  }).filter((rule, index, all) => all.findIndex((item) => item.field === rule.field) === index).slice(0, 3)
  const searchScope = normalizeWorkspaceSearchScope('production', typeof value.searchScope === 'string' ? value.searchScope : undefined)
  return {
    ...columns,
    widths: parseProductionColumnWidths(JSON.stringify(value.widths)),
    query: typeof value.query === 'string' ? value.query.slice(0, 1000) : '',
    ...(searchScope !== 'all' ? { searchScope } : {}),
    status: value.status === 'done'
      ? 'inbound'
      : typeof value.status === 'string' && isProductionView(value.status) && value.status !== 'todo' ? value.status : 'all',
    category: typeof value.category === 'string' && isProductionCategory(value.category) ? value.category : '',
    filters: normalizeProductionColumnFilters(parseWorkspaceColumnFilters(value.filters).filter((item) => productionFieldById.has(item.field) || item.field === 'orderStatus').slice(0, 50)),
    filterLogic: value.filterLogic === 'or' ? 'or' : 'and',
    sorts,
    sort: sorts[0] ?? null,
    pageSize: (WORKSPACE_PAGE_SIZES as readonly number[]).includes(Number(value.pageSize)) ? Number(value.pageSize) : 10,
  }
}

export function productionViewStateKey(raw: unknown): string {
  const state = normalizeProductionView(raw)
  const widths = Object.entries(state.widths)
    .filter(([field, width]) => field === '__actions' || width !== (productionFieldById.get(field)?.width ?? 128))
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify({ ...state, widths: Object.fromEntries(widths) })
}

export function parseProductionSavedViews(raw: string | null): ProductionSavedView[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(parsed)) return []
    const names = new Set<string>()
    const ids = new Set<string>()
    return parsed.flatMap((item, index): ProductionSavedView[] => {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.name !== 'string') return []
      const name = item.name.trim().slice(0, 40)
      if (!name || names.has(name.toLocaleLowerCase()) || ids.has(item.id)) return []
      names.add(name.toLocaleLowerCase()); ids.add(item.id)
      return [{ id: item.id.slice(0, 100), name, state: normalizeProductionView(item.state), sortOrder: Number.isInteger(item.sortOrder) ? Number(item.sortOrder) : index, isDefault: item.isDefault === true }]
    }).slice(0, 20)
  } catch { return [] }
}

export function productionRolePreset(role: 'sales' | 'order_follower' | 'handoff' | 'all'): ProductionViewState {
  const visible = role === 'sales'
    ? ['sku', 'image', 'status', 'mabangOrder', 'businessSku', 'productionRequirements', 'handler', 'orderType', 'urgency', 'orderQuantity', 'needsCadConfirmation', 'needsProductImages', 'needsMold', 'finalConfirmationImages', 'sampleResult', 'remark']
    : role === 'order_follower'
      ? ['sku', 'image', 'status', 'mabangOrder', 'followerSku', 'followerRequirements', 'salesperson', 'supplier', 'laborFlow', 'orderType', 'orderQuantity', 'needsProductImages', 'needsMold', 'cadImages', 'finalConfirmationImages', 'handler', 'remark']
      : role === 'handoff'
        ? ['sku', 'image', 'status', 'mabangOrder', 'salesperson', 'handler', 'orderType', 'orderQuantity', 'needsProductImages', 'needsMold', 'orderStatus', 'finalConfirmationImages', 'sampleImages', 'sampleResult', 'remark', 'updatedAt']
        : [...defaultProductionColumnOrder]
  return normalizeProductionView({ order: [...visible, ...defaultProductionColumnOrder], visible, frozen: ['sku', 'image'], filterLogic: 'and', sorts: [] })
}
