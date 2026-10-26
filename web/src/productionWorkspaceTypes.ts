import { WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH, workspaceColumnHeaderMinWidth, type WorkspaceColumnFilter, type WorkspaceField } from './WorkspaceListControls'
import type { ProductionCategory } from '../../shared/production-workspace-views'
import type { ProductionWorkflowEventFacts } from '../../shared/production-workflow-events'
import { SALE_CURRENCIES } from '../../shared/currencies'

export type ProductionPerson = { unionId: string; name: string | null }
export type ProductionSalePrice = { amount: number; currency: string; rmb: number; exchangeRate: number; exchangeRateMonth?: string | null }

export type ProductionListRecord = {
  id: string
  feishuRecordId: string | null
  mabangOrder?: string | null
  sku: string | null
  skuSource?: string
  relatedQuoteAmbiguous?: boolean
  syncStatus?: string | null
  image: string | null
  productionRequirements: string
  createMethod: string
  createMethodLabel: string
  orderType: string | null
  status: string
  cadResult: string | null
  sampleResult: string | null
  shipped: string | null
  voided: boolean
  complete: boolean
  handler: ProductionPerson | null
  salesperson: ProductionPerson | null
  quoter?: ProductionPerson | null
  purchaser?: ProductionPerson | null
  supplier?: string | null
  createdAt: string
  orderStatus?: string | null
  salePrice?: ProductionSalePrice | null
}

const legacyCreateMethodLabels = new Set(['报价系统', 'Excel 直建', '涨价', '样品转大货'])

export function normalizeProductionColumnFilters(filters: WorkspaceColumnFilter[]) {
  return filters.map((filter) => {
    if (filter.field !== 'createMethod') return filter
    const values = [...new Set(filter.values.map((value) => legacyCreateMethodLabels.has(value) ? '系统创建' : value))]
    return { ...filter, values }
  })
}

export type ProductionAttachment = { url: string; name: string; fileToken: string; contentType?: string }

export type ProductionWorkflowEvent = ProductionWorkflowEventFacts & {
  action: string
  actorUnionId: string | null
  actorName: string | null
  actorAvatarUrl: string | null
  createdAt: string
}

export type ProductionDetail = ProductionListRecord & {
  actions?: string[]
  canEditSalesFields?: boolean
  canEditFollowerFields?: boolean
  canSeeSupplier?: boolean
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
  productImages?: ProductionAttachment[]
  cadImages?: ProductionAttachment[]
  sampleImages?: ProductionAttachment[]
  moldImages?: ProductionAttachment[]
  workflowEvents?: ProductionWorkflowEvent[]
  sourceSkipLaborConfirmation?: boolean | null
}

export type ProductionListResponse = {
  view: string
  category?: ProductionCategory | null
  page: number
  pageSize: number
  total: number
  summary: { all: number; todo?: number; assign?: number; cad_submit: number; cad: number; supplier: number; sample: number; follow: number; product_media?: number; mold_media?: number; remake?: number; done: number; void: number }
  categories?: Record<ProductionCategory, number>
  permissions?: { createManual: boolean; creationRoles?: Array<'sales' | 'design_dev' | 'quoter'>; editSalesFields: boolean; editFollowerFields: boolean; canSeeSupplier?: boolean; actions: string[] }
  records: ProductionListRecord[]
  columnFilterFields?: Array<{ field: string; type?: string; options?: string[] }>
}

function productionField(id: string, label: string, type: WorkspaceField['type'], width: number, extra?: Partial<WorkspaceField>): WorkspaceField {
  return { id, label, type, width: Math.max(width, workspaceColumnHeaderMinWidth(label)), ...extra }
}

export const productionFields: WorkspaceField[] = [
  productionField('image', '产品图', 'image', 88),
  productionField('mabangOrder', '马帮单号', 'text', 160),
  productionField('sku', '业务 SKU', 'text', 160),
  productionField('productionRequirements', '生产要求', 'text', 300),
  productionField('orderType', '类型', 'status', 88, { options: ['样品', '大货'] }),
  productionField('status', '流程状态', 'status', 164, { options: ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交模具影像', '待提交样品图', '待确认样品', '待重新做判断', '待确认作废', '已完成', '已作废'] }),
  productionField('orderStatus', '下单状态', 'status', 128, { options: ['未下发', '已下发', '已变更', '已撤回'] }),
  productionField('salePrice', '售价（原币）', 'number', 116),
  productionField('saleCurrency', '售价单位', 'status', 100, { options: [...SALE_CURRENCIES] }),
  productionField('saleExchangeRate', '汇率', 'number', 100),
  productionField('salePriceRmb', '售价（人民币）', 'number', 132),
  productionField('cadResult', 'CAD', 'status', 96, { options: ['可生产', '重画', '作废'] }),
  productionField('sampleResult', '样品', 'status', 112, { options: ['入库发货', '确认做大货', '重新做'] }),
  productionField('handler', '跟单员', 'person', 120),
  productionField('salesperson', '业务员', 'person', 120),
  productionField('quoter', '报价员', 'person', 120),
  productionField('purchaser', '采购员', 'person', 120),
  productionField('supplier', '供应商', 'text', 160),
  productionField('createMethod', '创建方式', 'text', 112),
  productionField('createdAt', '创建时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  productionField('recordId', '记录 ID', 'text', 168),
]

export const defaultProductionColumnOrder = productionFields.map((field) => field.id)
export const defaultProductionVisibleFields = ['image', 'mabangOrder', 'sku', 'productionRequirements', 'orderType', 'status', 'orderStatus', 'salePrice', 'saleCurrency', 'saleExchangeRate', 'salePriceRmb', 'handler', 'quoter', 'purchaser', 'supplier', 'createdAt']
export const productionColumnStorageKey = 'aibj.production-table-columns.v1'
export const productionFieldById = new Map(productionFields.map((field) => [field.id, field]))
export const productionLeftAlignedFields = new Set(['mabangOrder', 'sku', 'productionRequirements', 'supplier', 'createdAt', 'recordId'])

export function productionAvailableFields(canSeeSupplier: boolean) {
  return productionFields.filter((field) => canSeeSupplier || field.id !== 'supplier')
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
  if (field === 'image') return record.image ?? ''
  if (field === 'mabangOrder') return record.mabangOrder ?? ''
  if (field === 'sku') return record.sku ?? ''
  if (field === 'productionRequirements') return record.productionRequirements ?? ''
  if (field === 'orderType') return record.orderType ?? ''
  if (field === 'status') return record.status
  if (field === 'orderStatus') return record.orderStatus ?? ''
  if (field === 'salePrice') return record.salePrice ? String(record.salePrice.amount) : ''
  if (field === 'saleCurrency') return record.salePrice?.currency ?? ''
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
  if (field === 'recordId') return record.feishuRecordId ?? record.id
  return ''
}
