import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { productionActionsFor, type ProductionWorkflowState } from '../../shared/production-order-workflow.js'
import { canCreateProductionOrder, productionAssignmentSubmitted } from './production-order-access.js'
import { productionDetailActionCapabilities } from './production-order-detail.js'

export function productionListActions(state: ProductionWorkflowState, input: {
  roles: Set<string>
  actionKeys: Set<string>
  unionId: string
  salespersonUnionId: string | null
}) {
  const handlerUnionId = state.handlerUnionId
  const canRequestClose = (input.roles.has('super_admin')
    || hasProductionFollowerRole(input.roles) && handlerUnionId === input.unionId
      && productionAssignmentSubmitted(state.workflowStatus, input.salespersonUnionId, handlerUnionId))
    && input.actionKeys.has('production.request_close')
  const canReviewClose = input.roles.has('production_closer')
    && (input.actionKeys.has('production.approve_close') || input.actionKeys.has('production.reject_close'))
  const capabilities = productionDetailActionCapabilities({
    isSuperAdmin: input.roles.has('super_admin'),
    isSalesOwner: canCreateProductionOrder(input.roles) && input.salespersonUnionId === input.unionId,
    isAssignedFollower: hasProductionFollowerRole(input.roles) && state.handlerUnionId === input.unionId,
  })
  return productionActionsFor({ ...state, salespersonUnionId: input.salespersonUnionId }, { ...capabilities, canRequestClose, canReviewClose })
    .filter((action) => input.actionKeys.has('production.' + action))
}
