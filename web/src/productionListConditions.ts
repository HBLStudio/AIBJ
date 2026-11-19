import { canSeeProductionConfirmedLaborFee, productionListFieldVisible } from '../../shared/production-list-fields'
import { normalizeProductionColumnFilters, type ProductionListResponse } from './productionWorkspaceTypes'
import type { WorkspaceColumnFilter, WorkspaceFilterLogic, WorkspaceSortRule } from './workspaceListModel'

export function productionListConditions(
  storedFilters: WorkspaceColumnFilter[],
  storedFilterLogic: WorkspaceFilterLogic,
  storedSorts: WorkspaceSortRule[],
  permissions: ProductionListResponse['permissions'],
  roles: string[],
) {
  const supplier = permissions?.canSeeSupplier === true
  const sameOwner = permissions?.canUseSameOwnerFields === true
  const fee = supplier && canSeeProductionConfirmedLaborFee(roles)
  const visible = (field: string) => field === 'supplier' && sameOwner || productionListFieldVisible(field, supplier, fee)
  const filters = normalizeProductionColumnFilters(storedFilters.filter((filter) => visible(filter.field)))
  const sorts = storedSorts.filter((sort) => sort.field !== 'cadResult' && visible(sort.field))
  return {
    filters,
    filterLogic: filters.length > 1 ? storedFilterLogic : 'and' as const,
    sorts,
  }
}
