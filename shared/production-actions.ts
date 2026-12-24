import { normalizeProductionStatus } from './production-workspace-views.js'
import { productionSameOwnerSupplierStep } from './production-field-editing.js'
import { inferProductionWorkflowStatus, isProductionWorkflowStatus, productionIsClosed, productionIsComplete, productionIsVoid, type ProductionAction, type ProductionWorkflowState, type ProductionWorkflowStatus, type ProductionView } from './production-order-workflow.js'

export const SALES_PRODUCTION_ACTIONS = new Set<ProductionAction>(['confirm_order', 'confirm_cad', 'confirm_sample', 'confirm_mold', 'void', 'mark_shipped', 'return_to_step'])
export const FOLLOWER_PRODUCTION_ACTIONS = new Set<ProductionAction>([
  'submit_cad',
  'confirm_void',
  'confirm_remake',
  'confirm_supplier',
  'withdraw_submission',
  'return_to_step',
  'submit_sample_photos',
  'submit_mold_photos',
])

export function productionActionReasonRequired(action: ProductionAction, extra?: string) {
  if (action === 'confirm_cad') return extra === '重画' || extra === '作废'
  if (action === 'confirm_sample') return extra === '退回重交影像'
  if (action === 'confirm_remake') return extra === '确认退货'
  if (action === 'void') return true
  if (action === 'return_to_step') return true
  if (action === 'withdraw_submission') return true
  if (action === 'reject_close') return true
  return false
}

function resolvedStatus(state: ProductionWorkflowState): ProductionWorkflowStatus {
  if (state.orderType === '串珠款') {
    if (!state.handlerUnionId?.trim()) return '待指派跟单员'
    if (state.hasFollowerSku) return '已完成'
    return state.workflowStatus === '已完成' ? '已完成' : '待跟单填写SKU'
  }
  if (productionSameOwnerSupplierStep(state.workflowStatus, state.salespersonUnionId, state.handlerUnionId)) return '待确认供应商'
  if (state.createMethod !== 'sample_to_bulk' && state.workflowStatus === '待确认供应商' && state.needsCadConfirmation !== false && !state.cadResult?.trim()) return '待提交CAD'
  const normalized = normalizeProductionStatus(state.workflowStatus ?? '')
  if (isProductionWorkflowStatus(normalized)) return normalized
  return inferProductionWorkflowStatus(state)
}

export function productionCanSubmitCad(state: ProductionWorkflowState) {
  return state.needsCadConfirmation !== false && resolvedStatus(state) === '待提交CAD'
}

export function productionCanConfirmCad(state: ProductionWorkflowState) {
  return state.needsCadConfirmation !== false && resolvedStatus(state) === '待确认CAD'
}

export function productionCanConfirmSupplier(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认供应商'
}

export function productionCanWithdrawSubmission(state: ProductionWorkflowState) {
  return state.isLocalProduction === true
    && resolvedStatus(state) === '工费确认中'
    && state.laborStatus === '报价处理'
    && !state.contractExportedAt
    && state.contractPreviouslyIssued !== true
    && state.relatedQuoteAmbiguous !== true
}

export function productionCanReturnToStep(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待提交CAD'
    && state.needsCadConfirmation !== false
    && !['sample_to_bulk', 'excel', 'price_increase'].includes(state.createMethod ?? '')
    && !productionIsComplete(state) && !productionIsVoid(state)
}

export function productionCanConfirmSample(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认样品'
}

export function productionCanVoid(state: ProductionWorkflowState) {
  const status = resolvedStatus(state)
  return !['已完成', '已作废', '待确认作废'].includes(status)
    && !productionIsComplete(state) && !productionIsVoid(state)
}

export function productionCanDirectVoid(state: ProductionWorkflowState) {
  return productionCanVoid(state) && state.designSalesperson !== true && resolvedStatus(state) === '待指派跟单员'
}

export function productionCanConfirmVoid(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认作废'
}

export function productionCanSubmitSamplePhotos(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待提交样品图'
}

export function productionCanSubmitMoldPhotos(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待提交模具影像'
}

export function productionCanConfirmMold(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认模具影像'
}

export function productionCanConfirmRemake(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待重新做判断'
}

export function productionCanAssignHandler(state: ProductionWorkflowState) {
  const status = resolvedStatus(state)
  return !['已完成', '已作废', '待确认作废'].includes(status) && (status === '待指派跟单员' || !state.handlerUnionId?.trim())
}

export function productionNextStatus(action: ProductionAction, extra?: string, orderType?: string | null, _hasCadImages?: boolean, needsCadConfirmation = true, needsProductImages = true): ProductionWorkflowStatus | null {
  if (action === 'withdraw_submission') return '待确认供应商'
  if (action === 'return_to_step') return extra === '待指派跟单员' ? extra : null
  if (action === 'submit_cad') return '待确认CAD'
  if (action === 'confirm_cad') {
    if (extra === '可生产') return '待确认供应商'
    if (extra === '重画') return '待提交CAD'
    if (extra === '作废') return '待确认作废'
  }
  if (action === 'confirm_supplier') return extra === 'skip_labor' ? '待合同下单' : '工费确认中'
  if (action === 'void') return '待确认作废'
  if (action === 'confirm_void') return '已作废'
  if (action === 'submit_mold_photos') return '待确认模具影像'
  if (action === 'confirm_mold') return '待提交样品图'
  if (action === 'submit_sample_photos') return !needsProductImages ? '已完成' : '待确认样品'
  if (action === 'confirm_sample') {
    if (extra === '入库发货') return '已完成'
    if (extra === '确认做大货') return '已完成'
    if (extra === '重新做') return '待重新做判断'
    if (extra === '退回重交影像') return needsProductImages ? '待提交样品图' : null
  }
  if (action === 'confirm_remake') {
    if (extra === '可以重新提供样品') return '待提交样品图'
    if (extra === '确认退货') return '已作废'
  }
  if (action === 'mark_shipped') return '已完成'
  // 指派跟单后必须先经过 CAD 提交和业务确认；是否已有附件不改变流程节点。
  // `sample_to_bulk` 复制单不经过此动作，它在创建时已沿用已确认的 CAD 结果。
  if (action === 'confirm_order') {
    if (orderType === '串珠款') return '待跟单填写SKU'
    return orderType ? needsCadConfirmation ? '待提交CAD' : '待确认供应商' : null
  }
  return null
}

export function productionActionAllowed(state: ProductionWorkflowState, action: ProductionAction) {
  if (action === 'request_close') return !productionIsClosed(state) && !productionIsVoid(state) && state.closeStatus !== '待审核' && resolvedStatus(state) !== '待确认作废'
  if (action === 'approve_close' || action === 'reject_close') return state.closeStatus === '待审核' && !productionIsClosed(state) && !productionIsVoid(state)
  if (state.closeStatus === '待审核') return false
  if (productionIsVoid(state) || productionIsComplete(state)) return false
  if (resolvedStatus(state) === '待确认作废') return action === 'confirm_void'
  if (action === 'submit_cad') return productionCanSubmitCad(state)
  if (action === 'confirm_cad') return productionCanConfirmCad(state)
  if (action === 'confirm_supplier') return productionCanConfirmSupplier(state)
  if (action === 'withdraw_submission') return productionCanWithdrawSubmission(state)
  if (action === 'return_to_step') return productionCanReturnToStep(state)
  if (action === 'confirm_sample') return productionCanConfirmSample(state)
  if (action === 'void') return productionCanVoid(state)
  if (action === 'confirm_void') return productionCanConfirmVoid(state)
  if (action === 'submit_sample_photos') return productionCanSubmitSamplePhotos(state)
  if (action === 'submit_mold_photos') return productionCanSubmitMoldPhotos(state)
  if (action === 'confirm_mold') return productionCanConfirmMold(state)
  if (action === 'confirm_remake') return productionCanConfirmRemake(state)
  if (action === 'confirm_order') return productionCanAssignHandler(state)
  if (action === 'mark_shipped') return (state.orderType === '样品' || state.orderType === '大货') && productionCanConfirmSample(state)
  return false
}

export function productionActionsFor(state: ProductionWorkflowState, input: { canSales: boolean; canFollow: boolean; canRequestClose?: boolean; canReviewClose?: boolean }) {
  const actions: ProductionAction[] = []
  if (state.closeStatus === '待审核') {
    if (input.canReviewClose) actions.push('approve_close', 'reject_close')
    return actions
  }
  if (productionIsClosed(state)) return actions
  const allow = (action: ProductionAction, actor: 'sales' | 'follower') => {
    if (!productionActionAllowed(state, action)) return
    if (actor === 'sales' && !input.canSales) return
    if (actor === 'follower' && !input.canFollow) return
    actions.push(action)
  }
  allow('confirm_order', 'sales')
  allow('submit_cad', 'follower')
  allow('confirm_cad', 'sales')
  allow('confirm_supplier', 'follower')
  allow('withdraw_submission', 'follower')
  if (input.canSales || input.canFollow) allow('return_to_step', input.canSales ? 'sales' : 'follower')
  allow('submit_sample_photos', 'follower')
  allow('submit_mold_photos', 'follower')
  allow('confirm_mold', 'sales')
  allow('confirm_sample', 'sales')
  allow('confirm_remake', 'follower')
  allow('void', 'sales')
  allow('confirm_void', 'follower')
  if (input.canRequestClose && productionActionAllowed(state, 'request_close')) actions.push('request_close')
  return actions
}
export function productionViewActions(view: ProductionView, input: { canSales: boolean; canFollow: boolean }) {
  const actions: ProductionAction[] = []
  if (!['done', 'void', 'void_pending'].includes(view) && input.canSales) actions.push('void')
  if (view === 'assign' && input.canSales) actions.push('confirm_order')
  if (view === 'cad_submit' && input.canFollow) actions.push('submit_cad')
  if (view === 'cad' && input.canSales) actions.push('confirm_cad')
  if (view === 'supplier' && input.canFollow) actions.push('confirm_supplier')
  if (view === 'mold_media' && input.canFollow) actions.push('submit_mold_photos')
  if (view === 'mold_confirm' && input.canSales) actions.push('confirm_mold')
  if (view === 'sample' && input.canSales) actions.push('confirm_sample')
  if (view === 'remake' && input.canFollow) actions.push('confirm_remake')
  if (view === 'void_pending' && input.canFollow) actions.push('confirm_void')
  if (view === 'all' && input.canSales) actions.push('confirm_order', 'confirm_cad', 'confirm_sample', 'confirm_mold')
  if (view === 'all' && input.canFollow) {
    actions.push('submit_cad', 'confirm_supplier', 'confirm_remake', 'confirm_void', 'submit_mold_photos')
  }
  return actions
}
