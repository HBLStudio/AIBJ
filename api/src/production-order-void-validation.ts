import { productionCanDirectVoid, type ProductionAction, type ProductionWorkflowState } from '../../shared/production-order-workflow.js'

export function assertProductionVoidMode(state: ProductionWorkflowState, action: ProductionAction, input: { expectedVoidMode?: string; cadResult?: string }, savedHandler?: string) {
  if (input.expectedVoidMode !== undefined) {
    const actual = action === 'confirm_void' ? 'confirm' : action === 'void' ? state.designSalesperson ? 'design' : productionCanDirectVoid(state) ? 'direct' : 'request' : null
    if (actual !== input.expectedVoidMode) throw Object.assign(new Error('production_order_void_mode_changed'), { statusCode: 409 })
  }
  if ((action === 'void' || (action === 'confirm_cad' && input.cadResult === '作废')) && !state.designSalesperson && !productionCanDirectVoid(state) && !state.handlerUnionId?.trim() && !savedHandler?.trim()) {
    throw Object.assign(new Error('production_order_void_handler_required'), { statusCode: 409 })
  }
}
