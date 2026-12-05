import type { ComponentProps } from 'react'
import { workspaceOrderStatusText } from './workspaceStatusColumn'
import { productionStatusDisplayLabel } from '../../shared/production-workspace-views'
import { ProductionFilterScopeRows } from './ProductionFilterScopeRows'
import { productionFilterScopes, type ProductionFilterScopeState } from './productionFilterScopes'
import { WorkspaceFilterFieldEditor, WorkspaceFilterSortControl } from './WorkspaceFilterSortControl'

export function ProductionFilterSortControl({ scope, onScopeChange, ...props }: Omit<ComponentProps<typeof WorkspaceFilterSortControl>, 'scopeFilters' | 'renderFilterEditor'> & {
  scope: ProductionFilterScopeState
  onScopeChange: (next: ProductionFilterScopeState) => void
}) {
  const scopes = productionFilterScopes(scope)
  return <WorkspaceFilterSortControl {...props}
    scopeFilters={scopes.length ? {
      count: scopes.length,
      content: <ProductionFilterScopeRows scope={scope} scopes={scopes} onChange={onScopeChange} />,
      onClear: () => onScopeChange({ view: 'all', category: '', query: '', searchScope: 'all' }),
    } : undefined}
    renderFilterEditor={args => <WorkspaceFilterFieldEditor {...args} displayValue={args.field === 'status' ? productionStatusDisplayLabel : args.field === 'orderStatus' ? workspaceOrderStatusText : undefined} />}
  />
}
