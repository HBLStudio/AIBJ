export const LABOR_LIST_EXPORT_PATH = '/api/labor-fee-confirmations/list-export-all'

// Widths are Excel character units; the order follows the complete labor list.
export const LABOR_LIST_EXPORT_FIELDS = [
  { id: 'sequence', label: '序号', width: 8 },
  { id: 'image', label: '产品图', width: 46 },
  { id: 'materialStyle', label: '材质·款式', width: 24 },
  { id: 'sku', label: 'SKU', width: 24 },
  { id: 'productionRequirements', label: '生产要求', width: 48 },
  { id: 'relatedQuoteId', label: '关联报价', width: 24 },
  { id: 'legacyLaborId', label: '原工费单号', width: 24 },
  { id: 'supplier', label: '供应商', width: 24 },
  { id: 'supplierNotes', label: '供应商备注', width: 48 },
  { id: 'quantity', label: '下单数量', width: 16 },
  { id: 'orderType', label: '订单类型', width: 16 },
  { id: 'laborType', label: '工费类型', width: 16 },
  { id: 'laborStatus', label: '流程状态', width: 18 },
  { id: 'orderStatus', label: '关联进度', width: 20 },
  { id: 'salesperson', label: '业务员', width: 18 },
  { id: 'quoter', label: '报价员', width: 18 },
  { id: 'finalAmount', label: '核定工费', width: 18 },
  { id: 'purchaseCost', label: '采购成本', width: 18 },
  { id: 'plateFee', label: '客户版费', width: 20 },
  { id: 'finalPlateFee', label: '供应商版费', width: 18 },
  { id: 'sampleFee', label: '样品费', width: 18 },
  { id: 'createdAt', label: '创建时间', width: 24 },
  { id: 'updatedAt', label: '更新时间', width: 24 },
  { id: 'recordId', label: '单据编号', width: 28 },
  { id: 'syncStatus', label: '同步状态', width: 16 },
] as const

export type LaborListExportField = typeof LABOR_LIST_EXPORT_FIELDS[number]
export type LaborListExportFieldId = LaborListExportField['id']
