import { normalizeProductionStatus, PRODUCTION_VIEWS, productionViewStatuses, type ProductionView } from './production-workspace-views.js'
export { PRODUCTION_VIEWS, PRODUCTION_CATEGORIES, isProductionCategory, productionCategorySql, productionStatusDisplayLabel, productionViewSql, productionWorkspaceVisibleSql, productionVoidSql, productionDoneSql, productionOpenSql, productionCadPendingSql, productionSamplePendingSql, type ProductionView, type ProductionCategory } from './production-workspace-views.js'

export const PRODUCTION_CREATE_METHODS = ['quote_system', 'manual', 'excel', 'price_increase', 'sample_to_bulk'] as const
export const PRODUCTION_WORKFLOW_STATUSES = [
  '待指派跟单员',
  '待提交CAD',
  '待确认CAD',
  '待确认供应商',
  '工费确认中',
  '待合同下单',
  '待提交模具影像',
  '待提交样品图',
  '待确认样品',
  '待重新做判断',
  '待确认作废',
  '已完成',
  '已作废',
] as const
export const PRODUCTION_CAD_RESULTS = ['可生产', '重画', '作废'] as const
export const PRODUCTION_SAMPLE_RESULTS = ['入库发货', '确认做大货', '重新做'] as const
export const PRODUCTION_REMAKE_RESULTS = ['可以重新提供样品', '确认退货'] as const
export const PRODUCTION_ORDER_TYPES = ['样品', '大货'] as const
export const PRODUCTION_URGENCY = ['紧急', '正常交期'] as const
export const PRODUCTION_SHIPPED = ['已发货', '未发货'] as const
export const PRODUCTION_ACTIONS = [
  'confirm_order',
  'confirm_cad',
  'confirm_sample',
  'confirm_remake',
  'void',
  'confirm_void',
  'mark_shipped',
  'submit_cad',
  'confirm_supplier',
  'submit_sample_photos',
  'submit_mold_photos',
] as const

export type ProductionCreateMethod = (typeof PRODUCTION_CREATE_METHODS)[number]
export type ProductionWorkflowStatus = (typeof PRODUCTION_WORKFLOW_STATUSES)[number]
export type ProductionCadResult = (typeof PRODUCTION_CAD_RESULTS)[number]
export type ProductionSampleResult = (typeof PRODUCTION_SAMPLE_RESULTS)[number]
export type ProductionRemakeResult = (typeof PRODUCTION_REMAKE_RESULTS)[number]
export type ProductionOrderType = (typeof PRODUCTION_ORDER_TYPES)[number]
export type ProductionAction = (typeof PRODUCTION_ACTIONS)[number]

export type ProductionWorkflowState = {
  createMethod: string | null
  orderType: string | null
  voidStatus: string | null
  cadResult: string | null
  sampleResult: string | null
  remakeResult: string | null
  shipped: string | null
  contractExportedAt: Date | string | null
  handlerUnionId: string | null
  orderQuantity: number | string | null
  workflowStatus?: string | null
  supplier?: string | null
  quoterUnionId?: string | null
  skipLaborConfirmation?: boolean | null
  hasCadImages?: boolean
  hasSampleImages?: boolean
  hasMoldImages?: boolean
  needsMold?: boolean | null
  needsCadConfirmation?: boolean | null
  sampleReturnedAt?: Date | string | null
  cadSubmittedAt?: Date | string | null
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

const followStatuses = new Set<string>(['工费确认中', '待合同下单', '待提交模具影像', '待寄回样品', '待提交样品图', '待重新做判断'])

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
  if (value === 'manual') return '人工创建'
  return '系统创建'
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
  if (labels.includes('大货') && !labels.includes('样品')) return '大货'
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

export function productionIsComplete(state: ProductionWorkflowState) {
  if (state.workflowStatus === '已完成') return true
  if (productionIsVoid(state)) return false
  if (state.orderType === '大货') return Boolean(state.contractExportedAt && state.shipped === '已发货')
  if (state.orderType === '样品') return state.shipped === '已发货' || state.sampleResult === '入库发货'
  return false
}

function hasText(value: string | null | undefined) {
  return Boolean(value?.trim())
}

function hasStamp(value: Date | string | null | undefined) {
  if (value instanceof Date) return !Number.isNaN(value.getTime())
  return Boolean(value && String(value).trim())
}

function supplierStepNeedsCad(state: Pick<ProductionWorkflowState, 'createMethod' | 'workflowStatus' | 'cadResult' | 'needsCadConfirmation'>) {
  return state.createMethod !== 'sample_to_bulk'
    && state.workflowStatus === '待确认供应商'
    && state.needsCadConfirmation !== false
    && !hasText(state.cadResult)
}

export function inferProductionWorkflowStatus(state: ProductionWorkflowState): ProductionWorkflowStatus {
  if (state.voidStatus === '作废' || state.remakeResult === '确认退货') return '已作废'
  if (productionIsComplete({ ...state, workflowStatus: null })) return '已完成'
  if (state.createMethod === 'excel' || state.createMethod === 'price_increase') return '工费确认中'
  if (!hasText(state.handlerUnionId)) return '待指派跟单员'
  if (state.needsCadConfirmation === false && state.cadResult !== '可生产') return '待确认供应商'
  if (state.cadResult === '重画') return '待提交CAD'
  if (!state.cadResult) {
    return state.hasCadImages || hasStamp(state.cadSubmittedAt) ? '待确认CAD' : '待提交CAD'
  }
  if (state.cadResult === '可生产') {
    if (state.sampleResult === '重新做') return '待重新做判断'
    if (state.orderType === '大货' && state.needsMold === true && hasStamp(state.contractExportedAt) && !state.hasMoldImages && !state.sampleResult) {
      return '待提交模具影像'
    }
    if ((state.orderType === '样品' || state.orderType === '大货') && hasStamp(state.contractExportedAt) && !state.sampleResult) {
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
  if (inferred === '已作废' || inferred === '已完成') return inferred
  if (inboundCadResult === '重画') return '待提交CAD'
  if (current === '待确认CAD' && inferred === '待提交CAD' && !inboundCadResult) return current
  if (current === '待合同下单' && inferred === '工费确认中') return current
  if (followStatuses.has(current) && (inferred === '待提交CAD' || inferred === '待确认CAD' || inferred === '待确认供应商')) return current
  return inferred
}

export function productionStatusAfterContractExport(orderType: string | null | undefined, needsMold = false): ProductionWorkflowStatus {
  if (orderType === '大货' && needsMold) return '待提交模具影像'
  return orderType === '样品' || orderType === '大货' ? '待提交样品图' : '已完成'
}

export function productionSamplePending(state: ProductionWorkflowState) {
  const status = state.workflowStatus || inferProductionWorkflowStatus(state)
  return status === '待确认样品' || status === '待寄回样品' || status === '待提交模具影像' || status === '待提交样品图'
}

export function productionMatchesView(view: ProductionView, state: ProductionWorkflowState): boolean {
  if (state.createMethod === 'excel') return false
  if (view === 'all') return true
  const storedStatus = normalizeProductionStatus(state.workflowStatus ?? '')
  const normalized = state.needsCadConfirmation === false && (storedStatus === '待提交CAD' || storedStatus === '待确认CAD')
    ? inferProductionWorkflowStatus(state)
    : storedStatus
  const status = isProductionWorkflowStatus(normalized)
    ? normalized
    : inferProductionWorkflowStatus(state)
  return productionViewStatuses[view].includes(status)
}

export const SALES_PRODUCTION_ACTIONS = new Set<ProductionAction>(['confirm_order', 'confirm_cad', 'confirm_sample', 'submit_mold_photos', 'void', 'mark_shipped'])
export const FOLLOWER_PRODUCTION_ACTIONS = new Set<ProductionAction>([
  'submit_cad',
  'confirm_void',
  'confirm_remake',
  'confirm_supplier',
  'submit_sample_photos',
])

export function productionActionReasonRequired(action: ProductionAction, extra?: string) {
  if (action === 'confirm_cad') return extra === '重画' || extra === '作废'
  if (action === 'void') return true
  return false
}

function resolvedStatus(state: ProductionWorkflowState): ProductionWorkflowStatus {
  if (supplierStepNeedsCad(state)) return '待提交CAD'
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

export function productionCanConfirmSample(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认样品'
}

export function productionCanVoid(state: ProductionWorkflowState) {
  const status = resolvedStatus(state)
  // 作废申请只属于业务确认 CAD 这一节点；后续节点只能由跟单确认已提交的申请。
  return status === '待确认CAD'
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

export function productionCanConfirmRemake(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待重新做判断'
}

export function productionCanAssignHandler(state: ProductionWorkflowState) {
  return !['已完成', '已作废', '待确认作废'].includes(resolvedStatus(state)) && !hasText(state.handlerUnionId)
}

export function productionNextStatus(action: ProductionAction, extra?: string, orderType?: string | null, _hasCadImages?: boolean, needsCadConfirmation = true): ProductionWorkflowStatus | null {
  if (action === 'submit_cad') return '待确认CAD'
  if (action === 'confirm_cad') {
    if (extra === '可生产') return '待确认供应商'
    if (extra === '重画') return '待提交CAD'
    if (extra === '作废') return '待确认作废'
  }
  if (action === 'confirm_supplier') return extra === 'skip_labor' ? '待合同下单' : '工费确认中'
  if (action === 'void') return '待确认作废'
  if (action === 'confirm_void') return '已作废'
  if (action === 'submit_sample_photos' || action === 'submit_mold_photos') return '待确认样品'
  if (action === 'confirm_sample') {
    if (extra === '入库发货') return '已完成'
    if (extra === '确认做大货') return '已完成'
    if (extra === '重新做') return '待重新做判断'
  }
  if (action === 'confirm_remake') {
    if (extra === '可以重新提供样品') return '待提交样品图'
    if (extra === '确认退货') return '已作废'
  }
  if (action === 'mark_shipped') return '已完成'
  // 指派跟单后必须先经过 CAD 提交和业务确认；是否已有附件不改变流程节点。
  // `sample_to_bulk` 复制单不经过此动作，它在创建时已沿用已确认的 CAD 结果。
  if (action === 'confirm_order') return orderType ? needsCadConfirmation ? '待提交CAD' : '待确认供应商' : null
  return null
}

export function productionActionAllowed(state: ProductionWorkflowState, action: ProductionAction) {
  if (action === 'submit_cad') return productionCanSubmitCad(state)
  if (action === 'confirm_cad') return productionCanConfirmCad(state)
  if (action === 'confirm_supplier') return productionCanConfirmSupplier(state)
  if (action === 'confirm_sample') return productionCanConfirmSample(state)
  if (action === 'void') return productionCanVoid(state)
  if (action === 'confirm_void') return productionCanConfirmVoid(state)
  if (action === 'submit_sample_photos') return productionCanSubmitSamplePhotos(state)
  if (action === 'submit_mold_photos') return productionCanSubmitMoldPhotos(state)
  if (action === 'confirm_remake') return productionCanConfirmRemake(state)
  if (action === 'confirm_order') return productionCanAssignHandler(state)
  if (action === 'mark_shipped') return resolvedStatus(state) === '待确认样品' || state.orderType === '样品'
  return false
}

export function productionActionsFor(state: ProductionWorkflowState, input: { canSales: boolean; canFollow: boolean }) {
  const actions: ProductionAction[] = []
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
  allow('submit_sample_photos', 'follower')
  allow('submit_mold_photos', 'sales')
  allow('confirm_sample', 'sales')
  allow('confirm_remake', 'follower')
  allow('void', 'sales')
  allow('confirm_void', 'follower')
  return actions
}
export function productionViewActions(view: ProductionView, input: { canSales: boolean; canFollow: boolean }) {
  const actions: ProductionAction[] = []
  if (view === 'cad' && input.canSales) actions.push('void')
  if (view === 'assign' && input.canSales) actions.push('confirm_order')
  if (view === 'cad_submit' && input.canFollow) actions.push('submit_cad')
  if (view === 'cad' && input.canSales) actions.push('confirm_cad')
  if (view === 'supplier' && input.canFollow) actions.push('confirm_supplier')
  if (view === 'mold_media' && input.canSales) actions.push('submit_mold_photos')
  if (view === 'sample' && input.canSales) actions.push('confirm_sample')
  if (view === 'remake' && input.canFollow) actions.push('confirm_remake')
  if (view === 'void' && input.canFollow) actions.push('confirm_void')
  if (view === 'all' && input.canSales) actions.push('confirm_order', 'confirm_cad', 'confirm_sample', 'submit_mold_photos')
  if (view === 'all' && input.canFollow) {
    actions.push('submit_cad', 'confirm_supplier', 'confirm_remake', 'confirm_void')
  }
  return actions
}
