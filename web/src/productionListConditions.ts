import { canSeeProductionConfirmedLaborFee, productionListFieldVisible } from '../../shared/production-list-fields'
import { normalizeProductionColumnFilters, type ProductionListResponse } from './productionWorkspaceTypes'
import type { WorkspaceColumnFilter, WorkspaceSort } from './workspaceListModel'

export function productionListConditions(storedFilters: WorkspaceColumnFilter[], storedSort: WorkspaceSort | null, permissions: ProductionListResponse['permissions'], roles: string[]) {
  const supplier = permissions?.canSeeSupplier === true
  const sameOwner = permissions?.canUseSameOwnerFields === true
  const fee = supplier && canSeeProductionConfirmedLaborFee(roles)
  const visible = (field: string) => field === 'supplier' && sameOwner || productionListFieldVisible(field, supplier, fee)
  return {
    filters: normalizeProductionColumnFilters(storedFilters.filter((filter) => visible(filter.field))),
    sort: storedSort && storedSort.field !== 'cadResult' && visible(storedSort.field) ? storedSort : null,
  }
}
