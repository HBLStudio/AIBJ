import { normalizeProductionStatus, PRODUCTION_VIEWS, productionHasShipment, productionViewStatuses, type ProductionView } from './production-workspace-views.js'
import { productionSameOwnerSupplierStep } from './production-field-editing.js'
export { PRODUCTION_VIEWS, PRODUCTION_CATEGORIES, isProductionCategory, productionCategorySql, productionStatusDisplayLabel, productionViewSql, productionWorkspaceVisibleSql, productionVoidSql, productionDoneSql, productionOpenSql, productionCadPendingSql, productionSamplePendingSql, type ProductionView, type ProductionCategory } from './production-workspace-views.js'

export const PRODUCTION_CREATE_METHODS = ['quote_system', 'manual', 'excel', 'price_increase', 'sample_to_bulk'] as const
export const PRODUCTION_WORKFLOW_STATUSES = [
  '待指派跟单员',
  '待提交CAD',
  '待确认CAD',
  '待确认供应商',
  '待跟单填写SKU',
  '工费确认中',
  '待合同下单',
  '待提交模具影像',
  '待确认模具影像',
  '待提交样品图',
  '待确认样品',
  '待重新做判断',
  '待确认作废',
  '已完成',
  '已结单',
  '已作废',
] as const
export const PRODUCTION_CAD_RESULTS = ['可生产', '重画', '作废'] as const
export const PRODUCTION_SAMPLE_RESULTS = ['入库发货', '确认做大货', '重新做', '退回重交影像'] as const
export const PRODUCTION_REMAKE_RESULTS = ['可以重新提供样品', '确认退货'] as const
export const PRODUCTION_ORDER_TYPES = ['样品', '大货', '串珠款'] as const
export const PRODUCTION_URGENCY = ['紧急', '正常交期'] as const
export const PRODUCTION_SHIPPED = ['已发货', '未发货'] as const
export const PRODUCTION_PAUSE_STATUSES = ['待确认暂停', '已暂停', '待确认启用'] as const
export type ProductionPauseStatus = (typeof PRODUCTION_PAUSE_STATUSES)[number]

export const PRODUCTION_ACTIONS = [
  'confirm_order',
  'confirm_cad',
  'confirm_sample',
  'confirm_remake',
  'void',
  'confirm_void',
  'request_pause',
  'confirm_pause',
  'request_resume',
  'confirm_resume',
  'mark_shipped',
  'submit_cad',
  'confirm_supplier',
  'submit_sample_photos',
  'submit_mold_photos',
  'confirm_mold',
  'withdraw_submission',
  'return_to_step',
  'request_close',
  'approve_close',
  'reject_close',
] as const

export type ProductionCreateMethod = (typeof PRODUCTION_CREATE_METHODS)[number]
export type ProductionWorkflowStatus = (typeof PRODUCTION_WORKFLOW_STATUSES)[number]
export type ProductionCadResult = (typeof PRODUCTION_CAD_RESULTS)[number]
export type ProductionSampleResult = (typeof PRODUCTION_SAMPLE_RESULTS)[number]
export type ProductionRemakeResult = (typeof PRODUCTION_REMAKE_RESULTS)[number]
export type ProductionOrderType = (typeof PRODUCTION_ORDER_TYPES)[number]
export type ProductionAction = (typeof PRODUCTION_ACTIONS)[number]

export type ProductionWorkflowState = {
  designSalesperson?: boolean
  salespersonUnionId?: string | null
  createMethod: string | null
  orderType: string | null
  voidStatus: string | null
  voidConfirmedAt?: Date | string | null
  cadResult: string | null
  sampleResult: string | null
  remakeResult: string | null
  shipped: string | null
  contractExportedAt: Date | string | null
  contractPreviouslyIssued?: boolean
  isLocalProduction?: boolean
  relatedQuoteAmbiguous?: boolean
  handlerUnionId: string | null
  hasFollowerSku?: boolean
  orderQuantity: number | string | null
  workflowStatus?: string | null
  laborStatus?: string | null
  laborReviewSubmitted?: boolean
  supplier?: string | null
  quoterUnionId?: string | null
  skipLaborConfirmation?: boolean | null
  hasCadImages?: boolean
  hasSampleImages?: boolean
  hasMoldImages?: boolean
  moldPhotosSubmittedAt?: Date | string | null
  moldConfirmedAt?: Date | string | null
  needsMold?: boolean | null
  needsCadConfirmation?: boolean | null
  needsProductImages?: boolean | null
  sampleReturnedAt?: Date | string | null
  samplePhotosSubmittedAt?: Date | string | null
  cadSubmittedAt?: Date | string | null
  closeStatus?: string | null
  pauseStatus?: string | null
}

const createMethodSet = new Set<string>(PRODUCTION_CREATE_METHODS)
const viewSet = new Set<string>(PRODUCTION_VIEWS)
const statusSet = new Set<string>(PRODUCTION_WORKFLOW_STATUSES)
const cadSet = new Set<string>(PRODUCTION_CAD_RESULTS)
const sampleSet = new Set<string>(PRODUCTION_SAMPLE_RESULTS)
const remakeSet = new Set<string>(PRODUCTION_REMAKE_RESULTS)
const orderTypeSet = new Set<string>(PRODUCTION_ORDER_TYPES)
const urgencySet = new Set<string>(PRODUCTION_URGENCY)
const shippedSet = new Set<string>(PRODUCTION_SHIPPED)
const actionSet = new Set<string>(PRODUCTION_ACTIONS)

const followStatuses = new Set<string>(['工费确认中', '待合同下单', '待提交模具影像', '待确认模具影像', '待寄回样品', '待提交样品图', '待重新做判断'])

export function isProductionCreateMethod(value: string): value is ProductionCreateMethod {
  return createMethodSet.has(value)
}

export function isProductionView(value: string): value is ProductionView {
  return viewSet.has(value)
}

export function isProductionWorkflowStatus(value: string): value is ProductionWorkflowStatus {
  return statusSet.has(value)
}

export function isProductionCadResult(value: string): value is ProductionCadResult {
  return cadSet.has(value)
}

export function isProductionSampleResult(value: string): value is ProductionSampleResult {
  return sampleSet.has(value)
}

export function isProductionRemakeResult(value: string): value is ProductionRemakeResult {
  return remakeSet.has(value)
}

export function isProductionOrderType(value: string): value is ProductionOrderType {
  return orderTypeSet.has(value)
}

export function isProductionUrgency(value: string) {
  return urgencySet.has(value)
}

export function isProductionShipped(value: string) {
  return shippedSet.has(value)
}

export function isProductionAction(value: string): value is ProductionAction {
  return actionSet.has(value)
}

export function productionCreateMethodLabel(value: string | null | undefined) {
  if (value === 'manual') return '手动新建'
  return '关联生成'
}

export function inferProductionCreateMethod(input: { quoteId?: string | null; origin?: string | null; sourceProductionOrderId?: string | null }) {
  if (input.origin === 'sample_to_bulk') return 'sample_to_bulk' as const
  if (input.sourceProductionOrderId) return 'price_increase' as const
  if (input.origin === 'design_dev' || input.origin === 'quoter') return 'excel' as const
  if (input.quoteId) return 'quote_system' as const
  return 'manual' as const
}

export function productionOrderTypeFromValue(value: unknown): ProductionOrderType | null {
  const items = Array.isArray(value) ? value : value == null ? [] : [value]
  const labels = items.map((item) => {
    if (typeof item === 'string') return item.trim()
    if (item && typeof item === 'object' && 'name' in item && typeof item.name === 'string') return item.name.trim()
    return ''
  }).filter(Boolean)
  if (labels.includes('串珠款') && !labels.includes('样品') && !labels.includes('大货')) return '串珠款'
  if (labels.includes('大货') && !labels.includes('样品')) return '大货'
  if (labels.includes('串珠款')) return '串珠款'
  if (labels.includes('样品') && !labels.includes('大货')) return '样品'
  if (labels.includes('大货')) return '大货'
  if (labels.includes('样品')) return '样品'
  return null
}

export function exclusiveOrderType(value: unknown): ProductionOrderType | null {
  return productionOrderTypeFromValue(value)
}

export function productionInitialWorkflowStatus(createMethod: string | null | undefined): ProductionWorkflowStatus {
  if (createMethod === 'sample_to_bulk') return '待确认供应商'
  if (createMethod === 'excel' || createMethod === 'price_increase') return '工费确认中'
  return '待指派跟单员'
}

export function productionIsVoid(state: Pick<ProductionWorkflowState, 'voidStatus' | 'remakeResult' | 'workflowStatus'>) {
  if (state.workflowStatus === '已作废') return true
  return state.voidStatus === '作废' || state.remakeResult === '确认退货'
}

export function productionIsClosed(state: Pick<ProductionWorkflowState, 'workflowStatus'>) {
  return state.workflowStatus === '已结单'
}

export function productionIsComplete(state: ProductionWorkflowState) {
  if (productionIsClosed(state)) return true
  if (state.workflowStatus === '已完成') return true
  if (productionIsVoid(state)) return false
  if (state.orderType === '串珠款') return state.hasFollowerSku === true
  return productionHasShipment(state)
}

function hasText(value: string | null | undefined) {
  return Boolean(value?.trim())
}

function hasStamp(value: Date | string | null | undefined) {
  if (value instanceof Date) return !Number.isNaN(value.getTime())
  return Boolean(value && String(value).trim())
}

export function inferProductionWorkflowStatus(state: ProductionWorkflowState): ProductionWorkflowStatus {
  if (productionIsClosed(state)) return '已结单'
  if (state.voidStatus === '作废' || state.remakeResult === '确认退货') return '已作废'
  if (productionIsComplete({ ...state, workflowStatus: null })) return '已完成'
  if (state.orderType === '串珠款') {
    if (!hasText(state.handlerUnionId)) return '待指派跟单员'
    return '待跟单填写SKU'
  }
  if (state.createMethod === 'excel' || state.createMethod === 'price_increase') return '工费确认中'
  if (!hasText(state.handlerUnionId)) return '待指派跟单员'
  if (productionSameOwnerSupplierStep(state.workflowStatus, state.salespersonUnionId, state.handlerUnionId)) return '待确认供应商'
  if (state.needsCadConfirmation === false && state.cadResult !== '可生产') return '待确认供应商'
  if (state.cadResult === '重画') return '待提交CAD'
  if (!state.cadResult) {
    return state.hasCadImages || hasStamp(state.cadSubmittedAt) ? '待确认CAD' : '待提交CAD'
  }
  if (state.cadResult === '可生产') {
    if (state.sampleResult === '重新做') return '待重新做判断'
    if (state.orderType === '大货' && state.needsMold === true && hasStamp(state.contractExportedAt) && !hasStamp(state.moldConfirmedAt) && !state.sampleResult) {
      return hasStamp(state.moldPhotosSubmittedAt) ? '待确认模具影像' : '待提交模具影像'
    }
    if ((state.orderType === '样品' || state.orderType === '大货') && hasStamp(state.contractExportedAt) && !state.sampleResult) {
      if (state.needsProductImages === false) {
        return '待提交样品图'
      }
      if (hasStamp(state.sampleReturnedAt) && state.hasSampleImages) return '待确认样品'
      return '待提交样品图'
    }
    if (!hasText(state.supplier) && !hasText(state.quoterUnionId)) return '待确认供应商'
    if (state.skipLaborConfirmation) return '待合同下单'
    return '工费确认中'
  }
  return '工费确认中'
}

export function mergeInboundWorkflowStatus(previous: string | null | undefined, inferred: ProductionWorkflowStatus, inboundCadResult: string | null) {
  const normalized = normalizeProductionStatus(previous ?? '')
  const current = isProductionWorkflowStatus(normalized) ? normalized : inferred
  if (current === '已结单' || inferred === '已结单') return '已结单'
  if (current === '已作废' || inferred === '已作废') return '已作废'
  if (current === '待确认作废') return current
  // Local mold review must be advanced by its explicit sales action.
  if (current === '待确认模具影像') return current
  if (inferred === '已完成') return inferred
  if (inboundCadResult === '重画') return '待提交CAD'
  if (current === '待确认CAD' && inferred === '待提交CAD' && !inboundCadResult) return current
  if (current === '待合同下单' && inferred === '工费确认中') return current
  if (followStatuses.has(current) && (inferred === '待提交CAD' || inferred === '待确认CAD' || inferred === '待确认供应商')) return current
  return inferred
}

export function productionProductImagesChoiceEditable(status: string | null | undefined) {
  return status === '待指派跟单员' || status === '待提交CAD' || status === '待确认CAD' || status === '待确认供应商'
}

export function productionStatusAfterContractExport(orderType: string | null | undefined, needsMold = false, _needsProductImages = true): ProductionWorkflowStatus {
  if (orderType === '大货' && needsMold) return '待提交模具影像'
  return orderType === '样品' || orderType === '大货' ? '待提交样品图' : '已完成'
}

export function productionSamplePending(state: ProductionWorkflowState) {
  const status = state.workflowStatus || inferProductionWorkflowStatus(state)
  return status === '待确认样品' || status === '待寄回样品' || status === '待提交模具影像' || status === '待确认模具影像' || status === '待提交样品图'
}

export function productionMatchesView(view: ProductionView, state: ProductionWorkflowState): boolean {
  if (state.createMethod === 'excel') return false
  if (view === 'returned') return state.remakeResult === '确认退货'
  const voided = productionIsVoid(state) && state.remakeResult !== '确认退货'
  if (view === 'void') return voided
  if (voided) return false
  if (view === 'all') return true
  if (view === 'closed') return productionIsClosed(state)
  if (view === 'close_pending') return state.closeStatus === '待审核' && !productionIsClosed(state)
  if (view === 'pause_pending') return state.pauseStatus === '待确认暂停' && !productionIsClosed(state) && !productionIsComplete(state) && state.workflowStatus !== '待确认作废'
  if (view === 'paused') return state.pauseStatus === '已暂停' && !productionIsClosed(state) && !productionIsComplete(state) && state.workflowStatus !== '待确认作废'
  if (view === 'resume_pending') return state.pauseStatus === '待确认启用' && !productionIsClosed(state) && !productionIsComplete(state) && state.workflowStatus !== '待确认作废'
  if (view === 'done' || view === 'inbound') {
    if (productionIsClosed(state)) return false
    return state.workflowStatus !== '待确认作废' && !productionIsVoid(state)
      && (view === 'done' ? productionIsComplete(state) : productionHasShipment(state))
  }
  if (view !== 'void_pending' && (state.pauseStatus === '待确认暂停' || state.pauseStatus === '已暂停' || state.pauseStatus === '待确认启用')) return false
  const storedStatus = normalizeProductionStatus(state.workflowStatus ?? '')
  const normalized = productionSameOwnerSupplierStep(storedStatus, state.salespersonUnionId, state.handlerUnionId)
    ? '待确认供应商'
    : state.needsCadConfirmation === false && (storedStatus === '待提交CAD' || storedStatus === '待确认CAD')
    ? inferProductionWorkflowStatus(state)
    : storedStatus
  const status = isProductionWorkflowStatus(normalized)
    ? normalized
    : inferProductionWorkflowStatus(state)
  return productionViewStatuses[view].includes(status)
}

export { SALES_PRODUCTION_ACTIONS, FOLLOWER_PRODUCTION_ACTIONS, productionActionReasonRequired, productionIsPausedOrPending, productionCanSubmitCad, productionCanConfirmCad, productionCanConfirmSupplier, productionCanWithdrawSubmission, productionCanConfirmSample, productionCanVoid, productionCanDirectVoid, productionCanConfirmVoid, productionCanRequestPause, productionCanConfirmPause, productionCanRequestResume, productionCanConfirmResume, productionRequiresSupplierScreenshot, productionCanSubmitSamplePhotos, productionCanSubmitMoldPhotos, productionCanConfirmRemake, productionCanAssignHandler, productionNextStatus, productionActionAllowed, productionActionsFor, productionViewActions } from './production-actions.js'
