import { WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH, workspaceColumnHeaderMinWidth, type WorkspaceField } from './WorkspaceListControls'
import type { WorkspaceListTimeCursor } from './workspaceListModel'
import { workspaceOrderStatusText } from './workspaceStatusColumn'

export type LaborQueueResponse = {
  testTotal?: number
  canUpdateLabor?: boolean
  records: LaborListRecord[]
  summary: { total: number; byStatus: Record<string, number>; byCategory?: Record<string, number> }
  total?: number
  page?: number
  pageSize?: number
  nextCursor?: WorkspaceListTimeCursor | null
  columnFilterFields?: Array<{ field: string; type?: string; options?: string[] }>
}

export type LaborPerson = { unionId?: string | null; name: string; avatarUrl?: string | null }
export type LaborImage = { url: string; name: string; fileToken?: string }

export type LaborListRecord = {
  id: string
  isDirectDesignDevEntry?: boolean
  productionQuoteId: string
  businessId?: string | null
  feishuRecordId: string | null
  bitableRecordUrl?: string | null
  legacyLaborId?: string | null
  legacyLaborUrl?: string | null
  productionRecordId: string | null
  relatedQuoteBusinessId?: string | null
  relatedQuoteId: string | null
  sku: string | null
  quantity: string | null
  productionRequirements: string | null
  specification?: string | null
  qualityRequirement?: string | null
  customerName?: string | null
  semiFinishedWeight?: string | null
  quoteQuantity?: string | null
  quoteLink?: string | null
  image: string | null
  material?: string | null
  style?: string | null
  supplierName: string | null
  supplierNotes?: string | null
  orderType?: string | null
  laborType: string | null
  laborStatus: string | null
  contractStatus: string | null
  salesperson?: LaborPerson | null
  quoter: LaborPerson | null
  purchaser: LaborPerson | null
  finalAmount: number | null
  purchaseCost: number | null
  plateFee: number | null
  finalPlateFee: number | null
  sampleFee?: number | null
  syncStatus: string
  createdAt?: string | null
  updatedAt: string
  voidedAt?: string | null
  urgentAt?: string | null
}

export type LaborDetail = Omit<LaborListRecord, 'purchaseCost' | 'plateFee' | 'finalPlateFee' | 'sampleFee'> & {
  recordScope?: 'regular' | 'test'
  fieldSaveToken?: string
  canCompleteProductionSupplier?: boolean
  recognitionResult?: string | null
  recognitionDetails?: Array<{ key: string; label: string; value: string; itemIndex?: number; itemCount?: number; imageUrl?: string }>
  salesperson: LaborPerson | null
  follower: LaborPerson | null
  salesPrice: string | null
  customerPlateFee: string | null
  finalPrice?: string | null
  finalPlateFee?: string | null
  sampleFee?: string | null
  modifiedSupplier?: string | null
  laborFee: string | null
  supplierPlateFee: string | null
  expectedWarehouseTime: string | null
  orderType: string | null
  followerNote: string | null
  businessNote: string | null
  quoteInfo: string | null
  productImages: LaborImage[]
  packagingImages: LaborImage[]
  logoImages: LaborImage[]
  cadImages: LaborImage[]
  finalConfirmationImages?: LaborImage[]
  relatedQuoteId?: string | null
  bossSavedAfterSubmit?: boolean
  editableFields?: string[]
  silverPrice?: string | null
  goldPrice?: string | null
  castingWeight?: string | null
  gramWeight?: string | null
  designDevUpload?: boolean
  isDirectDesignDevSkuEditable?: boolean
  detailRows?: Array<Record<string, unknown>>
}

export type LaborImageTab = 'product' | 'packaging' | 'logo' | 'cad' | 'finalConfirmation'

export const laborStatusOptions = ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单', '已作废']
export const laborTypeOptions = ['原始工费', '更新工费', '涨价工费']
export const orderStatusOptions = ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '已作废']

function laborField(id: string, label: string, type: WorkspaceField['type'], width: number, extra?: Partial<WorkspaceField>): WorkspaceField {
  return { id, label, type, width: Math.max(width, workspaceColumnHeaderMinWidth(label)), ...extra }
}

export const laborFields: WorkspaceField[] = [
  laborField('laborStatus', '状态', 'status', 184, { options: laborStatusOptions }),
  laborField('image', '产品图', 'image', 132),
  laborField('materialStyle', '材质·款式', 'text', 176),
  laborField('sku', 'SKU', 'text', 160),
  laborField('productionRequirements', '生产要求', 'text', 300),
  laborField('relatedQuoteId', '关联报价', 'text', 168),
  laborField('legacyLaborId', '原工费单号', 'text', 168),
  laborField('supplier', '供应商', 'text', 140),
  laborField('supplierNotes', '供应商备注', 'text', 280),
  laborField('quantity', '下单数量', 'number', 96),
  laborField('orderType', '订单类型', 'text', 128, { options: ['大货', '样品'] }),
  laborField('laborType', '工费类型', 'text', 128, { options: laborTypeOptions }),
  laborField('salesperson', '业务员', 'person', 128),
  laborField('quoter', '报价员', 'person', 128),
  laborField('finalAmount', '核定工费', 'number', 128),
  laborField('purchaseCost', '采购成本', 'number', 128),
  laborField('plateFee', '客户版费', 'number', 128),
  laborField('finalPlateFee', '供应商版费', 'number', 128),
  laborField('sampleFee', '样品费', 'number', 128),
  laborField('createdAt', '创建时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  laborField('updatedAt', '更新时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  laborField('recordId', '单据编号', 'text', 168),
  laborField('syncStatus', '同步状态', 'status', 128, { options: ['synced', 'pending', 'failed'] }),
]

export const defaultLaborColumnOrder = laborFields.map((field) => field.id)
export const defaultLaborVisibleFields = ['laborStatus', 'image', 'materialStyle', 'sku', 'relatedQuoteId', 'legacyLaborId', 'productionRequirements', 'supplier', 'supplierNotes', 'orderType', 'laborType', 'salesperson', 'quoter', 'finalAmount', 'purchaseCost', 'plateFee', 'finalPlateFee', 'sampleFee', 'createdAt', 'updatedAt']
export const laborFilterFields = [...laborFields, laborField('orderStatus', '关联进度', 'status', 128, { options: orderStatusOptions })]
export const laborColumnStorageKey = 'aibj.labor-table-columns.v2'
export const laborFieldById = new Map(laborFields.map((field) => [field.id, field]))

export function formatLaborAmount(value: number | null, places = 2) {
  return value === null || !Number.isFinite(value) ? '未填写' : `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: places, maximumFractionDigits: places })}`
}

export function laborFieldValue(field: string, record: LaborListRecord): string {
  if (field === 'image') return record.image ?? ''
  if (field === 'materialStyle') return [record.material, record.style].map((part) => part?.trim()).filter(Boolean).join('·')
  if (field === 'sku') return record.sku ?? ''
  if (field === 'productionRequirements') return record.productionRequirements ?? ''
  if (field === 'relatedQuoteId') return record.relatedQuoteBusinessId ?? record.relatedQuoteId ?? ''
  if (field === 'legacyLaborId') return record.legacyLaborId ?? ''
  if (field === 'supplier') return record.supplierName ?? ''
  if (field === 'supplierNotes') return record.supplierNotes ?? ''
  if (field === 'quantity') return record.quantity ?? ''
  if (field === 'orderType') return record.orderType ?? ''
  if (field === 'laborType') return record.laborType ?? ''
  if (field === 'laborStatus') return record.laborStatus ?? ''
  if (field === 'orderStatus') return workspaceOrderStatusText(record.contractStatus || '未下发')
  if (field === 'salesperson') return record.salesperson?.name ?? ''
  if (field === 'quoter') return record.quoter?.name ?? ''
  if (field === 'finalAmount') return record.finalAmount === null ? '' : String(record.finalAmount)
  if (field === 'purchaseCost') return record.purchaseCost === null ? '' : String(record.purchaseCost)
  if (field === 'plateFee') return record.plateFee === null ? '' : String(record.plateFee)
  if (field === 'finalPlateFee') return record.finalPlateFee === null ? '' : String(record.finalPlateFee)
  if (field === 'sampleFee') return record.sampleFee == null ? '' : String(record.sampleFee)
  if (field === 'createdAt' || field === 'updatedAt') return record[field] ?? ''
  if (field === 'recordId') return record.businessId || record.feishuRecordId || record.id
  return record.syncStatus
}

export function laborRecordKey(record: { businessId?: string | null; feishuRecordId?: string | null; id: string }) {
  return record.businessId || record.feishuRecordId || record.id
}
