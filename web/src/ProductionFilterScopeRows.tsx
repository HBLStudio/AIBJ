import { X } from 'lucide-react'
import { FieldPicker } from './WorkspaceFilterCondition'
import {
  changeProductionFilterScope, productionCategoryScopeLabels, productionViewScopeLabels,
  type ProductionFilterScope, type ProductionFilterScopeState,
} from './productionFilterScopes'
import type { WorkspaceColumnFilterMeta } from './workspaceListModel'

const emptyMeta = new Map<string, WorkspaceColumnFilterMeta>()
const workflowOptions = Object.entries(productionViewScopeLabels).map(([field, label]) => ({ field, label, preserveOrder: true, selectable: field !== 'todo' && field !== 'done' }))
const categoryOptions = [{ field: '', label: '全部', preserveOrder: true }, ...Object.entries(productionCategoryScopeLabels).map(([field, label]) => ({ field, label, preserveOrder: true }))]

export function ProductionFilterScopeRows({ scope, scopes, onChange }: {
  scope: ProductionFilterScopeState
  scopes: ProductionFilterScope[]
  onChange: (next: ProductionFilterScopeState) => void
}) {
  return <div className="mb-3 space-y-2 border-b border-border pb-3" role="group" aria-label="当前筛选范围">
    <p className="text-[13px] text-muted">同时满足以下范围</p>
    {scopes.map(item => <div key={item.key} data-production-filter-scope={item.key} className="grid grid-cols-[minmax(80px,1fr)_auto_minmax(0,1.6fr)_24px] items-center gap-2 text-[13px]">
      <span className="text-ink">{item.label}</span><span className="text-muted">{item.key === 'query' ? '包含' : '等于'}</span>
      {item.key === 'query'
        ? <input aria-label="搜索范围关键词" value={scope.query} onChange={event => onChange(changeProductionFilterScope(scope, item.key, event.target.value))} className="h-8 min-w-0 rounded-md border border-border bg-surface px-2 text-[13px] text-ink outline-none focus:border-brand focus:ring-2 focus:ring-focus" />
        : <FieldPicker value={item.value} fields={item.key === 'view' ? workflowOptions : categoryOptions} filterMeta={emptyMeta} ariaLabel={'选择' + item.label} onChange={value => onChange(changeProductionFilterScope(scope, item.key, value))} />}
      <button type="button" aria-label={'删除' + item.label + '条件'} title={'删除' + item.label + '条件'} onClick={event => {
        const dialog = event.currentTarget.closest('[role="dialog"]')
        onChange(changeProductionFilterScope(scope, item.key, ''))
        requestAnimationFrame(() => (dialog?.querySelector<HTMLElement>('[data-production-filter-scope] button, [data-production-filter-scope] input, button[aria-label$="筛选字段"]') ?? dialog?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true }))
      }} className="grid size-6 place-items-center rounded text-muted hover:bg-surface-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"><X size={14} aria-hidden="true" /></button>
    </div>)}
  </div>
}
