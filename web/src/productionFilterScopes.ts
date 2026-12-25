import { isProductionCategory, type ProductionCategory, type ProductionView } from '../../shared/production-workspace-views'
import { isProductionView } from '../../shared/production-order-workflow'
import { normalizeWorkspaceSearchScope, workspaceSearchScopeLabel } from '../../shared/workspace-search'

export type ProductionFilterScopeState = { view: ProductionView; category: ProductionCategory | ''; query: string; searchScope?: string }
export type ProductionFilterScopeKey = 'view' | 'category' | 'query'
export type ProductionFilterScope = { key: ProductionFilterScopeKey; label: string; value: string; valueLabel: string }

export const productionViewScopeLabels: Record<ProductionView, string> = {
  all: '全部', todo: '我的待办', assign: '业务指派跟单', cad_submit: '跟单提交CAD图', cad: '业务确认CAD图',
  supplier: '跟单确认供应商', sample: '业务确认产品', follow: '核费与下发中',
  product_media: '跟单提交产品影像', mold_media: '跟单提交版种影像', mold_confirm: '业务确认版种影像',
  remake: '跟单确认是否重做', pause_pending: '跟单确认暂停', paused: '已暂停生产', resume_pending: '跟单确认启用', void_pending: '跟单确认是否作废', done: '全部已完成', inbound: '已入库发货', closed: '结单', close_pending: '结单待审核', returned: '已退货', void: '已作废',
}
export const productionCategoryScopeLabels: Record<ProductionCategory, string> = {
  bulk: '大货', sample_order: '样品', bead: '串珠款', manual: '手动新建', system: '关联生成',
}

export function productionFilterScopes(state: ProductionFilterScopeState): ProductionFilterScope[] {
  const searchScope = normalizeWorkspaceSearchScope('production', state.searchScope)
  const searchLabel = searchScope === 'all' ? '搜索' : `搜索（${workspaceSearchScopeLabel('production', searchScope)}）`
  return [
    ...(state.view === 'all' ? [] : [{ key: 'view' as const, label: '流程范围', value: state.view, valueLabel: productionViewScopeLabels[state.view] }]),
    ...(state.category ? [{ key: 'category' as const, label: '分类', value: state.category, valueLabel: productionCategoryScopeLabels[state.category] }] : []),
    ...(state.query.trim() ? [{ key: 'query' as const, label: searchLabel, value: state.query, valueLabel: state.query }] : []),
  ]
}

export function changeProductionFilterScope(state: ProductionFilterScopeState, key: ProductionFilterScopeKey, value: string): ProductionFilterScopeState {
  if (key === 'query') return { ...state, query: value, ...(!value.trim() && state.searchScope !== undefined ? { searchScope: 'all' } : {}) }
  if (key === 'view') return value === '' || isProductionView(value) ? { ...state, view: (value || 'all') as ProductionView } : state
  return value === '' || isProductionCategory(value) ? { ...state, category: value as ProductionCategory | '' } : state
}
