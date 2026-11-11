import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { productionActionsFor, type ProductionWorkflowState } from '../../shared/production-order-workflow.js'
import { canCreateProductionOrder } from './production-order-access.js'
import { productionDetailActionCapabilities } from './production-order-detail.js'

export function productionListActions(state: ProductionWorkflowState, input: {
  roles: Set<string>
  actionKeys: Set<string>
  unionId: string
  salespersonUnionId: string | null
}) {
  return productionActionsFor({ ...state, salespersonUnionId: input.salespersonUnionId }, productionDetailActionCapabilities({
    isSuperAdmin: input.roles.has('super_admin'),
    isSalesOwner: canCreateProductionOrder(input.roles) && input.salespersonUnionId === input.unionId,
    isAssignedFollower: hasProductionFollowerRole(input.roles) && state.handlerUnionId === input.unionId,
  })).filter((action) => input.actionKeys.has('production.' + action))
}
