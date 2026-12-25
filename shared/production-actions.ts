import { normalizeProductionStatus } from './production-workspace-views.js'
import { productionSameOwnerSupplierStep } from './production-field-editing.js'
import { inferProductionWorkflowStatus, isProductionWorkflowStatus, productionIsClosed, productionIsComplete, productionIsVoid, type ProductionAction, type ProductionWorkflowState, type ProductionWorkflowStatus, type ProductionView } from './production-order-workflow.js'

export const SALES_PRODUCTION_ACTIONS = new Set<ProductionAction>(['confirm_order', 'confirm_cad', 'confirm_sample', 'confirm_mold', 'void', 'request_pause', 'request_resume', 'mark_shipped', 'return_to_step'])
export const FOLLOWER_PRODUCTION_ACTIONS = new Set<ProductionAction>([
  'submit_cad',
  'confirm_void',
  'confirm_pause',
  'confirm_resume',
  'confirm_remake',
  'confirm_supplier',
  'withdraw_submission',
  'return_to_step',
  'submit_sample_photos',
  'submit_mold_photos',
])

const PRE_SUPPLIER_DIRECT_VOID_STATUSES = new Set<string>(['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商', '待跟单填写SKU'])

export function productionIsPausedOrPending(state: Pick<ProductionWorkflowState, 'pauseStatus'>) {
  return state.pauseStatus === '待确认暂停' || state.pauseStatus === '已暂停' || state.pauseStatus === '待确认启用'
}

export function productionRequiresSupplierScreenshot(action: ProductionAction) {
  return action === 'confirm_pause' || action === 'confirm_resume' || action === 'confirm_void'
}

export function productionActionReasonRequired(action: ProductionAction, extra?: string) {
  if (action === 'confirm_cad') return extra === '重画' || extra === '作废'
  if (action === 'confirm_sample') return extra === '退回重交影像'
  if (action === 'confirm_remake') return extra === '确认退货' || extra === '恢复返工'
  if (action === 'void') return true
  if (action === 'request_pause') return true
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
  return !['已完成', '已作废', '已结单', '待确认作废'].includes(status)
    && state.pauseStatus !== '待确认暂停'
    && state.pauseStatus !== '待确认启用'
    && !productionIsComplete(state) && !productionIsVoid(state) && !productionIsClosed(state)
}

export function productionCanDirectVoid(state: ProductionWorkflowState) {
  if (!productionCanVoid(state)) return false
  const status = resolvedStatus(state)
  if (status === '待指派跟单员') return true
  if (state.contractPreviouslyIssued === true || Boolean(state.contractExportedAt)) return false
  return PRE_SUPPLIER_DIRECT_VOID_STATUSES.has(status)
}

export function productionCanConfirmVoid(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认作废'
}

export function productionCanRequestPause(state: ProductionWorkflowState) {
  const status = resolvedStatus(state)
  if (productionIsClosed(state) || productionIsComplete(state) || productionIsVoid(state)) return false
  if (state.closeStatus === '待审核' || status === '待确认作废') return false
  if (productionIsPausedOrPending(state)) return false
  if (status === '待指派跟单员' || !state.handlerUnionId?.trim()) return false
  return true
}

export function productionCanConfirmPause(state: ProductionWorkflowState) {
  if (productionIsClosed(state) || productionIsComplete(state) || productionIsVoid(state)) return false
  return state.pauseStatus === '待确认暂停'
}

export function productionCanRequestResume(state: ProductionWorkflowState) {
  if (productionIsClosed(state) || productionIsComplete(state) || productionIsVoid(state)) return false
  if (state.closeStatus === '待审核' || resolvedStatus(state) === '待确认作废') return false
  return state.pauseStatus === '已暂停'
}

export function productionCanConfirmResume(state: ProductionWorkflowState) {
  if (productionIsClosed(state) || productionIsComplete(state) || productionIsVoid(state)) return false
  return state.pauseStatus === '待确认启用'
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

export function productionCanRestoreRemake(state: ProductionWorkflowState) {
  return state.orderType === '样品' && state.workflowStatus === '已作废'
    && state.remakeResult === '确认退货' && state.sampleResult === '重新做'
    && !state.voidConfirmedAt
    && state.shipped !== '已发货' && Boolean(state.handlerUnionId?.trim())
    && state.closeStatus !== '待审核' && state.closeStatus !== '已通过' && !productionIsPausedOrPending(state)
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
    if (extra === '可以重新提供样品' || extra === '恢复返工') return '待提交样品图'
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
  if (action === 'request_close') return !productionIsClosed(state) && !productionIsVoid(state) && !productionIsPausedOrPending(state) && state.closeStatus !== '待审核' && resolvedStatus(state) !== '待确认作废'
  if (action === 'approve_close' || action === 'reject_close') return state.closeStatus === '待审核' && !productionIsClosed(state) && !productionIsVoid(state)
  if (state.closeStatus === '待审核') return false
  if (action === 'confirm_remake' && productionCanRestoreRemake(state)) return true
  if (productionIsVoid(state) || productionIsComplete(state)) return false
  if (resolvedStatus(state) === '待确认作废') return action === 'confirm_void'
  if (state.pauseStatus === '待确认暂停') return action === 'confirm_pause'
  if (state.pauseStatus === '待确认启用') return action === 'confirm_resume'
  if (state.pauseStatus === '已暂停') return action === 'request_resume' || action === 'void'
  if (action === 'request_pause') return productionCanRequestPause(state)
  if (action === 'confirm_pause') return productionCanConfirmPause(state)
  if (action === 'request_resume') return productionCanRequestResume(state)
  if (action === 'confirm_resume') return productionCanConfirmResume(state)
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
  allow('request_pause', 'sales')
  allow('confirm_pause', 'follower')
  allow('request_resume', 'sales')
  allow('confirm_resume', 'follower')
  allow('void', 'sales')
  allow('confirm_void', 'follower')
  if (input.canRequestClose && productionActionAllowed(state, 'request_close')) actions.push('request_close')
  return actions
}
export function productionViewActions(view: ProductionView, input: { canSales: boolean; canFollow: boolean }) {
  const actions: ProductionAction[] = []
  if (!['done', 'void', 'void_pending', 'pause_pending', 'resume_pending'].includes(view) && input.canSales) actions.push('void')
  if (view === 'assign' && input.canSales) actions.push('confirm_order')
  if (view === 'cad_submit' && input.canFollow) actions.push('submit_cad')
  if (view === 'cad' && input.canSales) actions.push('confirm_cad')
  if (view === 'supplier' && input.canFollow) actions.push('confirm_supplier')
  if (view === 'mold_media' && input.canFollow) actions.push('submit_mold_photos')
  if (view === 'mold_confirm' && input.canSales) actions.push('confirm_mold')
  if (view === 'sample' && input.canSales) actions.push('confirm_sample')
  if (view === 'remake' && input.canFollow) actions.push('confirm_remake')
  if (view === 'pause_pending' && input.canFollow) actions.push('confirm_pause')
  if (view === 'paused' && input.canSales) actions.push('request_resume')
  if (view === 'resume_pending' && input.canFollow) actions.push('confirm_resume')
  if (view === 'void_pending' && input.canFollow) actions.push('confirm_void')
  if (view === 'all' && input.canSales) actions.push('confirm_order', 'confirm_cad', 'confirm_sample', 'confirm_mold', 'request_pause', 'request_resume')
  if (view === 'all' && input.canFollow) {
    actions.push('submit_cad', 'confirm_supplier', 'confirm_remake', 'confirm_pause', 'confirm_resume', 'confirm_void', 'submit_mold_photos')
  }
  return actions
}
