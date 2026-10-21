export const PRODUCTION_CREATE_METHODS = ['quote_system', 'manual', 'excel', 'price_increase', 'sample_to_bulk'] as const
export const PRODUCTION_VIEWS = ['all', 'cad_submit', 'cad', 'supplier', 'sample', 'follow', 'done', 'void'] as const
export const PRODUCTION_WORKFLOW_STATUSES = [
  '待指派跟单员',
  '待提交CAD',
  '待确认CAD',
  '待确认供应商',
  '工费确认中',
  '待合同下单',
  '待寄回样品',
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
  'mark_sample_returned',
  'confirm_supplier',
  'submit_sample_photos',
] as const

export type ProductionCreateMethod = (typeof PRODUCTION_CREATE_METHODS)[number]
export type ProductionView = (typeof PRODUCTION_VIEWS)[number]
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

const followStatuses = new Set<string>(['工费确认中', '待合同下单', '待寄回样品', '待提交样品图', '待重新做判断'])
const voidStatuses = new Set<string>(['待确认作废', '已作废'])
const terminalStatuses = new Set<string>(['已完成', '已作废'])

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
  if (value === 'manual') return '手工新建'
  if (value === 'excel') return 'Excel 直建'
  if (value === 'price_increase') return '涨价'
  if (value === 'sample_to_bulk') return '样品转大货'
  return '报价系统'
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
  if (state.workflowStatus === '已作废' || state.workflowStatus === '待确认作废') return true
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

export function inferProductionWorkflowStatus(state: ProductionWorkflowState): ProductionWorkflowStatus {
  if (state.voidStatus === '作废' || state.remakeResult === '确认退货') return '已作废'
  if (productionIsComplete({ ...state, workflowStatus: null })) return '已完成'
  if (state.createMethod === 'excel' || state.createMethod === 'price_increase') return '工费确认中'
  if (!hasText(state.handlerUnionId)) return '待指派跟单员'
  if (state.cadResult === '重画') return '待提交CAD'
  if (!state.cadResult) {
    return state.hasCadImages || hasStamp(state.cadSubmittedAt) ? '待确认CAD' : '待提交CAD'
  }
  if (state.cadResult === '可生产') {
    if (state.sampleResult === '重新做') return '待重新做判断'
    if ((state.orderType === '样品' || state.orderType === '大货') && hasStamp(state.contractExportedAt) && !state.sampleResult) {
      if (hasStamp(state.sampleReturnedAt) && state.hasSampleImages) return '待确认样品'
      if (hasStamp(state.sampleReturnedAt)) return '待提交样品图'
      return '待寄回样品'
    }
    if (!hasText(state.supplier) && !hasText(state.quoterUnionId)) return '待确认供应商'
    if (state.skipLaborConfirmation) return '待合同下单'
    return '工费确认中'
  }
  return '工费确认中'
}

export function mergeInboundWorkflowStatus(previous: string | null | undefined, inferred: ProductionWorkflowStatus, inboundCadResult: string | null) {
  const current = previous && isProductionWorkflowStatus(previous) ? previous : inferred
  if (inferred === '已作废' || inferred === '已完成') return inferred
  if (inboundCadResult === '重画') return '待提交CAD'
  if (current === '待确认CAD' && inferred === '待提交CAD' && !inboundCadResult) return current
  if (current === '待合同下单' && inferred === '工费确认中') return current
  if (followStatuses.has(current) && (inferred === '待提交CAD' || inferred === '待确认CAD' || inferred === '待确认供应商')) return current
  return inferred
}

export function productionStatusAfterContractExport(orderType: string | null | undefined): ProductionWorkflowStatus {
  return orderType === '样品' || orderType === '大货' ? '待寄回样品' : '已完成'
}

export function productionStatusDisplayLabel(status: string, orderType: string | null | undefined) {
  if (orderType !== '大货') return status
  const labels: Record<string, string> = {
    待寄回样品: '待寄回大货',
    待提交样品图: '待提交大货影像',
    待确认样品: '待确认大货',
  }
  return labels[status] ?? status
}

export function productionSamplePending(state: ProductionWorkflowState) {
  const status = state.workflowStatus || inferProductionWorkflowStatus(state)
  return status === '待确认样品' || status === '待寄回样品' || status === '待提交样品图'
}

export function productionMatchesView(view: ProductionView, state: ProductionWorkflowState) {
  if (state.createMethod === 'excel') return false
  if (view === 'all') return true
  const status = state.workflowStatus && isProductionWorkflowStatus(state.workflowStatus)
    ? state.workflowStatus
    : inferProductionWorkflowStatus(state)
  if (view === 'void') return voidStatuses.has(status)
  if (view === 'done') return status === '已完成'
  if (view === 'cad_submit') return status === '待提交CAD'
  if (view === 'cad') return status === '待确认CAD'
  if (view === 'supplier') return status === '待确认供应商'
  if (view === 'sample') return status === '待确认样品'
  return followStatuses.has(status)
}

export const SALES_PRODUCTION_ACTIONS = new Set<ProductionAction>(['confirm_order', 'confirm_cad', 'confirm_sample', 'void', 'mark_shipped'])
export const FOLLOWER_PRODUCTION_ACTIONS = new Set<ProductionAction>([
  'submit_cad',
  'confirm_void',
  'confirm_remake',
  'mark_sample_returned',
  'confirm_supplier',
  'submit_sample_photos',
])

export function productionActionReasonRequired(action: ProductionAction, extra?: string) {
  if (action === 'confirm_cad') return extra === '重画' || extra === '作废'
  if (action === 'void') return true
  return false
}

function resolvedStatus(state: ProductionWorkflowState): ProductionWorkflowStatus {
  if (state.workflowStatus && isProductionWorkflowStatus(state.workflowStatus)) return state.workflowStatus
  return inferProductionWorkflowStatus(state)
}

export function productionCanSubmitCad(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待提交CAD'
}

export function productionCanConfirmCad(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认CAD'
}

export function productionCanConfirmSupplier(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认供应商'
}

export function productionCanConfirmSample(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认样品'
}

export function productionCanVoid(state: ProductionWorkflowState) {
  const status = resolvedStatus(state)
  return !terminalStatuses.has(status) && status !== '待确认作废'
}

export function productionCanConfirmVoid(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待确认作废'
}

export function productionCanSubmitSamplePhotos(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待提交样品图'
}

export function productionCanMarkSampleReturned(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待寄回样品'
}

export function productionCanConfirmRemake(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待重新做判断'
}

export function productionCanAssignHandler(state: ProductionWorkflowState) {
  return resolvedStatus(state) === '待指派跟单员' && !hasText(state.handlerUnionId)
}

export function productionNextStatus(action: ProductionAction, extra?: string, orderType?: string | null, hasCadImages?: boolean): ProductionWorkflowStatus | null {
  if (action === 'submit_cad') return '待确认CAD'
  if (action === 'confirm_cad') {
    if (extra === '可生产') return '待确认供应商'
    if (extra === '重画') return '待提交CAD'
    if (extra === '作废') return '待确认作废'
  }
  if (action === 'confirm_supplier') return extra === 'skip_labor' ? '待合同下单' : '工费确认中'
  if (action === 'void') return '待确认作废'
  if (action === 'confirm_void') return '已作废'
  if (action === 'mark_sample_returned') return '待提交样品图'
  if (action === 'submit_sample_photos') return '待确认样品'
  if (action === 'confirm_sample') {
    if (extra === '入库发货') return '已完成'
    if (extra === '确认做大货') return '已完成'
    if (extra === '重新做') return '待重新做判断'
  }
  if (action === 'confirm_remake') {
    if (extra === '可以重新提供样品') return '待寄回样品'
    if (extra === '确认退货') return '已作废'
  }
  if (action === 'mark_shipped') return '已完成'
  if (action === 'confirm_order') return orderType ? hasCadImages === false ? '待确认供应商' : '待提交CAD' : null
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
  if (action === 'mark_sample_returned') return productionCanMarkSampleReturned(state)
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
  allow('mark_sample_returned', 'follower')
  allow('submit_sample_photos', 'follower')
  allow('confirm_sample', 'sales')
  allow('confirm_remake', 'follower')
  allow('void', 'sales')
  allow('confirm_void', 'follower')
  return actions
}

export function productionViewActions(view: ProductionView, input: { canSales: boolean; canFollow: boolean }) {
  const actions: ProductionAction[] = []
  if (input.canSales && view !== 'done' && view !== 'void') actions.push('void')
  if (view === 'cad_submit' && input.canFollow) actions.push('submit_cad')
  if (view === 'cad' && input.canSales) actions.push('confirm_cad')
  if (view === 'supplier' && input.canFollow) actions.push('confirm_supplier')
  if (view === 'sample' && input.canSales) actions.push('confirm_sample')
  if (view === 'follow' && input.canFollow) {
    actions.push('mark_sample_returned', 'confirm_remake')
  }
  if (view === 'void' && input.canFollow) actions.push('confirm_void')
  if (view === 'all' && input.canSales) actions.push('confirm_order', 'confirm_cad', 'confirm_sample')
  if (view === 'all' && input.canFollow) {
    actions.push('submit_cad', 'confirm_supplier', 'mark_sample_returned', 'confirm_remake', 'confirm_void')
  }
  return actions
}

export function productionWorkspaceVisibleSql(alias = 'po', testOnly = false) {
  const conditions = [`${alias}.create_method <> 'excel'`]
  conditions.push(`${alias}.payload->>'productionFlow' IS DISTINCT FROM 'feishu'`)
  if (testOnly) conditions.push(`${alias}.payload->>'origin' = 'test'`)
  return conditions.join(' AND ')
}

export function productionVoidSql(alias = 'po') {
  return `(COALESCE(${alias}.workflow_status, '') IN ('待确认作废', '已作废') OR COALESCE(${alias}.void_status, '') = '作废' OR COALESCE(${alias}.remake_result, '') = '确认退货')`
}

export function productionDoneSql(alias = 'po') {
  return `(COALESCE(${alias}.workflow_status, '') = '已完成' OR (NOT ${productionVoidSql(alias)} AND (
  (${alias}.order_type = '大货' AND EXISTS (
     SELECT 1 FROM production_quotes pq
      WHERE pq.production_record_id = ${alias}.feishu_record_id AND pq.deleted_at IS NULL
        AND pq.contract_status IN ('已下发', '已变更')
  ))
  OR (${alias}.order_type = '样品' AND (COALESCE(${alias}.shipped, '') = '已发货' OR COALESCE(${alias}.sample_result, '') = '入库发货'))
)))`
}

export function productionOpenSql(alias = 'po') {
  return `(NOT ${productionVoidSql(alias)} AND NOT ${productionDoneSql(alias)})`
}

export function productionCadPendingSql(alias = 'po') {
  return `${productionWorkspaceVisibleSql(alias)} AND COALESCE(${alias}.workflow_status, '') = '待确认CAD'`
}

export function productionSamplePendingSql(alias = 'po') {
  return `${productionWorkspaceVisibleSql(alias)} AND COALESCE(${alias}.workflow_status, '') = '待确认样品'`
}

export function productionViewSql(view: ProductionView, alias = 'po', testOnly = false) {
  const visible = productionWorkspaceVisibleSql(alias, testOnly)
  if (view === 'all') return visible
  if (view === 'void') return `${visible} AND COALESCE(${alias}.workflow_status, '') IN ('待确认作废', '已作废')`
  if (view === 'done') return `${visible} AND COALESCE(${alias}.workflow_status, '') = '已完成'`
  if (view === 'cad_submit') return `${visible} AND COALESCE(${alias}.workflow_status, '') = '待提交CAD'`
  if (view === 'cad') return `${visible} AND COALESCE(${alias}.workflow_status, '') = '待确认CAD'`
  if (view === 'supplier') return `${visible} AND COALESCE(${alias}.workflow_status, '') = '待确认供应商'`
  if (view === 'sample') return `${visible} AND COALESCE(${alias}.workflow_status, '') = '待确认样品'`
  return `${visible} AND COALESCE(${alias}.workflow_status, '') IN ('工费确认中', '待合同下单', '待寄回样品', '待提交样品图', '待重新做判断')`
}
