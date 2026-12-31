export const WORKSPACE_CUSTOM_EXPORT_PATH = '/api/workspace-custom-export'
export const MAX_WORKSPACE_CUSTOM_EXPORT_RECORDS = 5000

export type WorkspaceCustomExportKind = 'quotation' | 'labor' | 'contract'

export const WORKSPACE_CUSTOM_EXPORT_FIELDS = {
  quotation: [
    { id: 'image', label: '产品图' },
    { id: 'cadImages', label: 'CAD图' },
    { id: 'materialStyle', label: '材质·款式' },
    { id: 'sku', label: 'SKU' },
    { id: 'legacySystemId', label: '原报价单号' },
    { id: 'description', label: '产品描述' },
    { id: 'customer', label: '客户名称' },
    { id: 'status', label: '状态' },
    { id: 'orderStatus', label: '关联进度' },
    { id: 'salesperson', label: '业务员' },
    { id: 'quoter', label: '报价员' },
    { id: 'submittedAt', label: '创建时间' },
    { id: 'reviewSubmittedAt', label: '业务提交时间' },
    { id: 'approvedAt', label: '审核通过时间' },
    { id: 'totalWeight', label: '总重' },
    { id: 'metalPrice', label: '金/银价' },
    { id: 'purchaseCost', label: '采购成本' },
    { id: 'designFees', label: '版费/画图费' },
  ],
  labor: [
    { id: 'laborStatus', label: '状态' },
    { id: 'image', label: '产品图' },
    { id: 'materialStyle', label: '材质·款式' },
    { id: 'sku', label: 'SKU' },
    { id: 'productionRequirements', label: '生产要求' },
    { id: 'relatedQuoteId', label: '关联报价' },
    { id: 'legacyLaborId', label: '原工费单号' },
    { id: 'supplier', label: '供应商' },
    { id: 'supplierNotes', label: '供应商备注' },
    { id: 'quantity', label: '下单数量' },
    { id: 'orderType', label: '订单类型' },
    { id: 'laborType', label: '工费类型' },
    { id: 'salesperson', label: '业务员' },
    { id: 'quoter', label: '报价员' },
    { id: 'finalAmount', label: '核定工费' },
    { id: 'purchaseCost', label: '采购成本' },
    { id: 'plateFee', label: '客户版费' },
    { id: 'finalPlateFee', label: '供应商版费' },
    { id: 'sampleFee', label: '样品费' },
    { id: 'createdAt', label: '创建时间' },
    { id: 'updatedAt', label: '更新时间' },
    { id: 'recordId', label: '单据编号' },
    { id: 'syncStatus', label: '同步状态' },
  ],
  contract: [
    { id: 'contractStatus', label: '流程状态' },
    { id: 'image', label: '产品图' },
    { id: 'materialStyle', label: '材质·款式' },
    { id: 'sku', label: 'SKU' },
    { id: 'productionRequirements', label: '生产要求' },
    { id: 'supplier', label: '供应商' },
    { id: 'quoter', label: '报价员' },
    { id: 'purchaser', label: '采购员' },
    { id: 'laborType', label: '工费类型' },
    { id: 'quantity', label: '下单数量' },
    { id: 'finalPrice', label: '核定工费' },
    { id: 'finalPlateFee', label: '供应商版费' },
    { id: 'sampleFee', label: '样品费' },
    { id: 'ownerConfirmedAt', label: '工费通过时间' },
    { id: 'exportedAt', label: '合同下发时间' },
    { id: 'voidedAt', label: '作废时间' },
    { id: 'updatedAt', label: '更新时间' },
    { id: 'recordId', label: '单据编号' },
    { id: 'syncStatus', label: '同步状态' },
  ],
} as const

export type WorkspaceCustomExportField = (typeof WORKSPACE_CUSTOM_EXPORT_FIELDS)[WorkspaceCustomExportKind][number]['id']

export function normalizeWorkspaceCustomExportFields(kind: WorkspaceCustomExportKind, values: readonly string[]) {
  const allowed = new Set<string>(WORKSPACE_CUSTOM_EXPORT_FIELDS[kind].map(({ id }) => id))
  const result: string[] = []
  for (const value of values) {
    if (allowed.has(value) && !result.includes(value)) result.push(value)
  }
  return result
}

export function initialWorkspaceCustomExportFields(kind: WorkspaceCustomExportKind, visibleIds: readonly string[] = []) {
  const normalized = normalizeWorkspaceCustomExportFields(kind, visibleIds)
  return normalized.length ? normalized : WORKSPACE_CUSTOM_EXPORT_FIELDS[kind].map(({ id }) => id)
}
