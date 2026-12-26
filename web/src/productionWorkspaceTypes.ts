import { WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH, workspaceColumnHeaderMinWidth, type WorkspaceColumnFilter, type WorkspaceField } from './WorkspaceListControls'
import type { ProductionCategory } from '../../shared/production-workspace-views'
import type { ProductionWorkflowEventFacts } from '../../shared/production-workflow-events'
import { normalizeProductionStatusFilterValues, PRODUCTION_COMPLETION_OUTCOMES, productionStatusDisplayLabel } from '../../shared/production-workspace-views'
import { SALE_CURRENCIES } from '../../shared/currencies'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options'
import { productionListAttachmentFields, productionListBooleanFields, productionListNumberFields, productionListRestrictedFields, productionListTextFields, type ProductionListExtraValues } from '../../shared/production-list-fields'
import { isProductionTimelinessColumn, PRODUCTION_TIMELINESS_COLUMNS } from '../../shared/production-custom-export'
import type { ProductionTimelinessColumnValues } from '../../shared/production-timeliness'
import { formatBeijingDateTime } from './dateTime'

export type ProductionPerson = { unionId: string; name: string | null; avatarUrl?: string | null }
export type ProductionSalePrice = { amount: number; currency: string; rmb: number; exchangeRate: number; exchangeRateMonth?: string | null }
export type ProductionSameOwnerAccess = { editSalesFields: boolean; editFollowerFields: boolean; actions: string[] }

export type ProductionListRecord = ProductionListExtraValues & Partial<Record<(typeof productionListAttachmentFields)[number], ProductionAttachment[]>> & {
  id: string
  rowHeight?: number
  actions?: string[]
  designSalesperson?: boolean
  canResubmit?: boolean
  contractReturnPending?: boolean
  sameOwnerAccess?: ProductionSameOwnerAccess
  designSourceSync?: boolean
  finalConfirmationFromCad?: boolean
  businessId?: string | null
  feishuRecordId: string | null
  mabangOrder?: string | null
  sku: string | null
  businessSku?: string | null
  followerSku?: string | null
  followerSkuHidden?: boolean
  skuSource?: string
  hasLinkedQuote?: boolean
  supplierDraftLinkConflict?: boolean
  relatedQuoteAmbiguous?: boolean
  syncStatus?: string | null
  image: string | null
  productImages?: ProductionAttachment[]
  productionRequirements: string
  aiGeneratedSku?: string | null
  businessRequirements?: string | null
  followerRequirements?: string | null
  createMethod: string
  createMethodLabel: string
  orderType: string | null
  supplierMissingDetails?: string[]
  status: string
  outcome?: string | null
  laborStatus?: string | null
  cadResult: string | null
  sampleResult: string | null
  shipped: string | null
  voided: boolean
  complete: boolean
  closeStatus?: string | null
  closeRequestedBy?: ProductionPerson | null
  closeRequestedAt?: string | null
  closeRequestNote?: string | null
  closeReviewedBy?: ProductionPerson | null
  closeReviewedAt?: string | null
  closeReviewNote?: string | null
  pauseStatus?: string | null
  pauseRequestedBy?: ProductionPerson | null
  pauseRequestedAt?: string | null
  pauseRequestNote?: string | null
  pauseConfirmedBy?: ProductionPerson | null
  pauseConfirmedAt?: string | null
  pauseConfirmNote?: string | null
  underlyingWorkflowStatus?: string | null
  contractPreviouslyIssued?: boolean
  canReviewCloseInFeishu?: boolean
  handler: ProductionPerson | null
  salesperson: ProductionPerson | null
  quoter?: ProductionPerson | null
  purchaser?: ProductionPerson | null
  supplier?: string | null
  createdAt: string
  updatedAt?: string | null
  pushedAt?: string | null
  timeliness?: ProductionTimelinessColumnValues
  orderStatus?: string | null
  salePrice?: ProductionSalePrice | null
  saleCurrency?: string | null
}

const legacyCreateMethodLabels = new Set(['报价系统', 'Excel 直建', '涨价', '样品转大货', '系统创建'])

export function normalizeProductionColumnFilters(filters: WorkspaceColumnFilter[]) {
  return filters.filter((filter) => !['cadResult', 'confirmedLaborFee', 'supplierNote'].includes(filter.field)).map((filter) => {
    if (filter.field === 'status') {
      return { ...filter, values: normalizeProductionStatusFilterValues(filter.values) }
    }
    if (filter.field === 'laborFlow') {
      const values = [...new Set(filter.values.map((value) => value === '需要工费审核' ? '是' : value === '直接合同下单' ? '否' : value))]
      return { ...filter, values }
    }
    if (filter.field !== 'createMethod') return filter
    const values = [...new Set(filter.values.map((value) => value === '人工创建' ? '手动新建' : legacyCreateMethodLabels.has(value) ? '关联生成' : value))]
    return { ...filter, values }
  })
}

export type ProductionAttachment = { url: string; name: string; fileToken: string; contentType?: string }

export type ProductionStateChange = {
  id: string
  changeType: 'pause' | 'resume' | 'void'
  status: 'pending_confirm' | 'confirmed' | 'direct_voided'
  workflowStatusBefore: string | null
  requestedBy: ProductionPerson
  requestedAt: string
  requestReason: string | null
  confirmedBy: ProductionPerson | null
  confirmedAt: string | null
  confirmNote: string | null
  confirmationImages: ProductionAttachment[]
}

export type ProductionWorkflowEvent = ProductionWorkflowEventFacts & {
  action: string
  actorUnionId: string | null
  actorName: string | null
  actorAvatarUrl: string | null
  createdAt: string
}

export type ProductionDetail = ProductionListRecord & {
  workspaceEditor?: boolean
  actions?: string[]
  canEditSalesFields?: boolean
  canEditMabangOrder?: boolean
  canEditFollowerFields?: boolean
  canEditAcrossWorkflow?: boolean
  canSeeSupplier?: boolean
  canSeeConfirmedLaborFee?: boolean
  followerSkuVisible?: boolean
  cadConfirmedAt: string | null
  sampleConfirmedAt: string | null
  sampleReturnedAt: string | null
  remakeResult: string | null
  voidStatus: string | null
  urgency: string | null
  remark: string | null
  productionRequirements: string | null
  quoteDetails: string | null
  syncStatus: string | null
  payload: unknown
  cadImages?: ProductionAttachment[]
  sampleImages?: ProductionAttachment[]
  moldImages?: ProductionAttachment[]
  workflowEvents?: ProductionWorkflowEvent[]
  sourceSkipLaborConfirmation?: boolean | null
  sourceNeedsProductImages?: boolean | null
  hasLinkedContract?: boolean
  contractExportedAt?: string | null
  stateChanges?: ProductionStateChange[]
}

export type ProductionListResponse = {
  testTotal?: number
  view: string
  category?: ProductionCategory | null
  page: number
  pageSize: number
  total: number
  summary: { all: number; todo?: number; assign?: number; cad_submit: number; cad: number; supplier: number; sample: number; follow: number; product_media?: number; mold_media?: number; mold_confirm?: number; remake?: number; pause_pending?: number; paused?: number; resume_pending?: number; void_pending?: number; done: number; inbound?: number; closed?: number; close_pending?: number; returned?: number; void: number }
  categories?: Record<ProductionCategory, number>
  permissions?: { createManual: boolean; creationRoles?: Array<'sales' | 'design_dev' | 'quoter'>; editSalesFields: boolean; editFollowerFields: boolean; canSeeSupplier?: boolean; canSeeConfirmedLaborFee?: boolean; canUseSameOwnerFields?: boolean; actions: string[] }
  records: ProductionListRecord[]
  columnFilterFields?: Array<{ field: string; type?: string; options?: string[] }>
}

function productionField(id: string, label: string, type: WorkspaceField['type'], width: number, extra?: Partial<WorkspaceField>): WorkspaceField {
  return { id, label, type, width: Math.max(width, workspaceColumnHeaderMinWidth(label)), ...extra }
}

export const productionFields: WorkspaceField[] = [
  productionField('status', '状态', 'status', 184, { options: ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交模具影像', '待确认模具影像', '待提交样品图', '待确认样品', '待重新做判断', '待确认暂停', '已暂停', '待确认启用', '待确认作废', '结单待审核', ...PRODUCTION_COMPLETION_OUTCOMES, '已结单', '退货', '作废'] }),
  productionField('image', '产品图', 'image', 184),
  productionField('mabangOrder', '马帮单号', 'text', 160),
  productionField('sku', '当前SKU', 'text', 160),
  productionField('businessSku', '业务SKU', 'text', 160),
  productionField('followerSku', '跟单SKU', 'text', 160),
  productionField('productionRequirements', '业务生产要求', 'text', 300),
  productionField('followerRequirements', '跟单生产要求', 'text', 300),
  productionField('aiGeneratedSku', 'AI生成SKU', 'text', 320),
  productionField('orderType', '订单类型', 'status', 96, { options: ['样品', '大货', '串珠款'] }),
  productionField('urgency', '紧急程度', 'status', 116, { options: ['紧急', '正常交期'] }),
  productionField('orderQuantity', '下单数量', 'number', 112),
  productionField('needsCadConfirmation', '需确认CAD图', 'status', 164, { options: ['是', '否'] }),
  productionField('needsProductImages', '需产品影像', 'status', 164, { options: ['是', '否'] }),
  productionField('needsMold', '需确认版种', 'status', 164, { options: ['是', '否'] }),
  productionField('style', '款式', 'status', 128, { options: [...STYLE_OPTIONS] }),
  productionField('material', '材质', 'status', 112, { options: [...MATERIAL_OPTIONS] }),
  productionField('expectedQuantity', '预计大货数量', 'number', 132),
  productionField('salePrice', '客户售价（原币）', 'number', 132),
  productionField('saleCurrency', '售价币种', 'status', 100, { options: [...SALE_CURRENCIES] }),
  productionField('saleExchangeRate', '汇率', 'number', 100),
  productionField('salePriceRmb', '客户售价（人民币）', 'number', 148),
  productionField('customerVersionFee', '客户版费', 'number', 112),
  productionField('quoteDetails', '报价明细', 'text', 240),
  productionField('remark', '业务备注', 'text', 240),
  productionField('sampleResult', '产品确认结果', 'status', 112, { options: ['入库发货', '确认做大货', '重新做'] }),
  productionField('handler', '跟单员', 'person', 120),
  productionField('salesperson', '业务员', 'person', 120),
  productionField('quoter', '报价员', 'person', 120),
  productionField('purchaser', '采购员', 'person', 120),
  productionField('supplier', '供应商', 'text', 160),
  productionField('laborFlow', '需工费审核', 'status', 148, { options: ['是', '否'] }),
  productionField('supplierUnitPrice', '供应商参考价', 'number', 128),
  productionField('gramWeight', '克重', 'number', 100),
  productionField('castingWeight', '倒模重量', 'number', 112),
  productionField('importedTotal', '旧表参考合计', 'text', 164),
  productionField('customerLogos', 'LOGO图', 'image', 160),
  productionField('dxfFiles', 'DXF图纸', 'image', 180),
  productionField('packagingImages', '包装图', 'image', 160),
  productionField('cadImages', 'CAD图', 'image', 160),
  productionField('sampleImages', '产品影像', 'image', 176),
  productionField('moldImages', '版种影像', 'image', 176),
  productionField('finalConfirmationImages', '合同确认图', 'image', 176),
  productionField('createMethod', '创建方式', 'text', 112),
  productionField('createdAt', '创建时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  productionField('updatedAt', '更新时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  productionField('pushedAt', '业务指派跟单时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  ...PRODUCTION_TIMELINESS_COLUMNS.map(({ id, label, type }) => productionField(id, label, type, type === 'time' ? WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH : 148)),
  productionField('recordId', '单据编号', 'text', 168),
]

export const defaultProductionColumnOrder = productionFields.map((field) => field.id)
export const defaultProductionVisibleFields = [...defaultProductionColumnOrder]
export const defaultProductionFrozenFieldIds = ['status', 'sku', 'image'] as const
export const productionOrderStatusFilterField = productionField('orderStatus', '关联进度', 'status', 128, { options: ['未下发', '已下发', '已变更', '已撤回'] })
export const productionColumnStorageKey = 'aibj.production-table-columns.v2'
export const productionFieldById = new Map(productionFields.map((field) => [field.id, field]))

export function isMissingSupplierDetail(record: Pick<ProductionListRecord, 'supplierMissingDetails'>, field: string) {
  const missing = record.supplierMissingDetails
  if (!missing?.length) return false
  if (field === 'needsProductImages' && missing.includes('是否需要提供产品影像')) return true
  if (field === 'needsMold' && missing.includes('需要确认版种')) return true
  const label = productionFieldById.get(field)?.label
  return Boolean(label && missing.includes(label))
}
export const productionLeftAlignedFields = new Set(productionFields.filter((field) => ['text', 'time', 'person'].includes(field.type)).map((field) => field.id))

export function productionAvailableFields(canSeeSupplier: boolean, canSeeConfirmedLaborFee = canSeeSupplier, canUseSameOwnerFields = false) {
  return productionFields.filter((field) => (canSeeSupplier || field.id === 'supplier' && canUseSameOwnerFields || !productionListRestrictedFields.has(field.id)) && (field.id !== 'confirmedLaborFee' || canSeeConfirmedLaborFee))
}

export function productionPayloadText(payload: unknown, key: string) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return ''
  const value = (payload as Record<string, unknown>)[key]
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

export function productionFollowerHidesRestrictedFields(canSalesAct: boolean, canFollowAct: boolean) {
  return canFollowAct && !canSalesAct
}

export function productionFieldValue(field: string, record: ProductionListRecord): string {
  if (isProductionTimelinessColumn(field)) {
    const value = record.timeliness?.[field]
    return typeof value === 'number' ? String(value) : formatBeijingDateTime(value)
  }
  if (field === 'laborFlow') return record.laborFlow === '否' ? '否' : '是'
  if (productionListTextFields.some((id) => id === field) || productionListNumberFields.some((id) => id === field)) return record[field as (typeof productionListTextFields)[number] | (typeof productionListNumberFields)[number]] ?? ''
  if (productionListBooleanFields.some((id) => id === field)) {
    const value = record[field as (typeof productionListBooleanFields)[number]]
    return value === true ? '是' : value === false ? '否' : ''
  }
  if (productionListAttachmentFields.some((id) => id === field)) return record[field as (typeof productionListAttachmentFields)[number]]?.length ? '1' : ''
  if (field === 'image') return record.image ?? ''
  if (field === 'mabangOrder') return record.mabangOrder ?? ''
  if (field === 'sku') return record.sku ?? ''
  if (field === 'businessSku') return record.businessSku ?? ''
  if (field === 'followerSku') return record.followerSku ?? ''
  if (field === 'productionRequirements') return record.productionRequirements ?? ''
  if (field === 'followerRequirements') return record.followerRequirements ?? ''
  if (field === 'orderType') return record.orderType ?? ''
  if (field === 'status') return productionStatusDisplayLabel(record.outcome ?? record.status, record.orderType, record.laborStatus)
  if (field === 'orderStatus') return record.orderStatus ?? ''
  if (field === 'salePrice') return record.salePrice ? String(record.salePrice.amount) : ''
  if (field === 'saleCurrency') return record.saleCurrency ?? record.salePrice?.currency ?? ''
  if (field === 'saleExchangeRate') return record.salePrice ? String(record.salePrice.exchangeRate) : ''
  if (field === 'salePriceRmb') return record.salePrice ? String(record.salePrice.rmb) : ''
  if (field === 'cadResult') return record.cadResult ?? ''
  if (field === 'sampleResult') return record.sampleResult ?? ''
  if (field === 'handler') return record.handler?.name ?? ''
  if (field === 'salesperson') return record.salesperson?.name ?? ''
  if (field === 'quoter') return record.quoter?.name ?? ''
  if (field === 'purchaser') return record.purchaser?.name ?? ''
  if (field === 'supplier') return record.supplier ?? ''
  if (field === 'createMethod') return record.createMethodLabel
  if (field === 'createdAt') return record.createdAt
  if (field === 'updatedAt') return record.updatedAt ?? ''
  if (field === 'pushedAt') return record.pushedAt ?? ''
  if (field === 'recordId') return record.businessId ?? record.feishuRecordId ?? record.id
  return ''
}
