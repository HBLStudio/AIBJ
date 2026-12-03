import { quoteTableColumns } from './QuoteListControls'
import { canFilterQuoteColumn, materialStyleFilterMeta, mergeFilterOptions, type QuoteListColumnFilterMeta, type QuoteListColumnFilterType } from './QuoteListColumnFilter'
import { workspaceStatusFilterLabel } from './workspaceStatusColumn'
import type { WorkspaceFilterFieldOption } from './workspaceFilterTypes'

export const quoteStatusOptions = ['业务确认', '报价审核', '审核通过', '退回业务']
const orderStatusOptions = ['未下生产单', '未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '工费报价处理中', '工费待审核', '工费审核通过', '工费退回报价', '工费退回跟单', '已下生产单']
const extraLabels: Record<string, string> = {
  material: '材质', style: '款式', amount: '报价金额', recognitionStatus: '识别状态',
}
const duplicateFields = new Set(['material', 'style'])

export function quoteWorkspaceFilterMeta(serverFields: QuoteListColumnFilterMeta[]) {
  const map = new Map(serverFields.map((field) => [field.field, field]))
  map.set('materialStyle', materialStyleFilterMeta(serverFields))
  for (const column of quoteTableColumns) {
    if (map.has(column.id) || !canFilterQuoteColumn(column.id)) continue
    const type: QuoteListColumnFilterType = column.id === 'totalWeight' || column.type === 'status' || column.type === 'person'
      ? 'select'
      : column.type === 'time' ? 'date' : column.type === 'image' ? 'image' : column.type === 'number' ? 'number' : 'text'
    map.set(column.id, { field: column.id, type, options: column.id === 'status' ? quoteStatusOptions : column.id === 'orderStatus' ? orderStatusOptions : [] })
  }
  if (!map.has('orderStatus')) map.set('orderStatus', { field: 'orderStatus', type: 'select', options: orderStatusOptions })
  map.set('status', { field: 'status', type: 'select', options: mergeFilterOptions(quoteStatusOptions, map.get('status')?.options ?? []) })
  return map
}

export function quoteWorkspaceFieldOptions(meta: Map<string, QuoteListColumnFilterMeta>): WorkspaceFilterFieldOption[] {
  return [...meta.keys()].flatMap((field) => {
    const label = workspaceStatusFilterLabel(field)
      ?? quoteTableColumns.find((column) => column.id === field)?.label ?? extraLabels[field]
    // Server query metadata is not a source of user-visible field names.
    if (!label) return []
    return [{ field, label, ...(duplicateFields.has(field) ? { selectable: false } : {}) }]
  })
}
