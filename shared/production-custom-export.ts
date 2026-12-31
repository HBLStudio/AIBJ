import { productionListFieldVisible } from './production-list-fields.js'

export const PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH = '/api/production-workspace/custom-export/preference'
export const PRODUCTION_CUSTOM_EXPORT_PATH = '/api/production-workspace/custom-export'
export const MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS = 5000

export const PRODUCTION_TIMELINESS_COLUMNS = [
  { id: 'supplierConfirmedAt', label: '跟单确认供应商时间', type: 'time' },
  { id: 'cadConfirmedAt', label: '业务确认CAD时间', type: 'time' },
  { id: 'procurementOrderedAt', label: '采购下单时间', type: 'time' },
  { id: 'samplePhotosSubmittedAt', label: '跟单提交产品影像', type: 'time' },
  { id: 'supplierConfirmationDays', label: '业务指派-确认供应商（天）', type: 'number' },
  { id: 'cadDrawingDays', label: 'CAD出图时效（天）', type: 'number' },
  { id: 'laborConfirmationDays', label: '确认工费时效（天）', type: 'number' },
  { id: 'supplierProductionDays', label: '供应商生产时间（天）', type: 'number' },
  { id: 'fullProcessDays', label: '全流程时效（天）', type: 'number' },
] as const

const productionTimelinessColumnIds: ReadonlySet<string> = new Set(PRODUCTION_TIMELINESS_COLUMNS.map(({ id }) => id))

export function isProductionTimelinessColumn(id: string): id is (typeof PRODUCTION_TIMELINESS_COLUMNS)[number]['id'] {
  return productionTimelinessColumnIds.has(id)
}

export const PRODUCTION_TIMELINESS_EXPORT_FIELDS = [
  { id: 'pushedAt', label: '业务指派跟单时间' },
  ...PRODUCTION_TIMELINESS_COLUMNS.map(({ id, label }) => ({ id, label })),
] as const

/** Labels match the production list. Images are embedded in their selected columns; other files keep their names. */
export const PRODUCTION_CUSTOM_EXPORT_FIELDS = [
  { id: 'status', label: '状态' },
  { id: 'image', label: '产品图' },
  { id: 'mabangOrder', label: '马帮单号' },
  { id: 'sku', label: '当前SKU' },
  { id: 'businessSku', label: '业务SKU' },
  { id: 'followerSku', label: '跟单SKU' },
  { id: 'productionRequirements', label: '业务生产要求' },
  { id: 'followerRequirements', label: '跟单生产要求' },
  { id: 'aiGeneratedSku', label: 'AI生成SKU' },
  { id: 'orderType', label: '订单类型' },
  { id: 'urgency', label: '紧急程度' },
  { id: 'orderQuantity', label: '下单数量' },
  { id: 'needsCadConfirmation', label: '需确认CAD图' },
  { id: 'needsProductImages', label: '需产品影像' },
  { id: 'needsMold', label: '需确认版种' },
  { id: 'style', label: '款式' },
  { id: 'material', label: '材质' },
  { id: 'expectedQuantity', label: '预计大货数量' },
  { id: 'salePrice', label: '客户售价（原币）' },
  { id: 'saleCurrency', label: '售价币种' },
  { id: 'saleExchangeRate', label: '汇率' },
  { id: 'salePriceRmb', label: '客户售价（人民币）' },
  { id: 'customerVersionFee', label: '客户版费' },
  { id: 'quoteDetails', label: '报价明细' },
  { id: 'remark', label: '业务备注' },
  { id: 'sampleResult', label: '产品确认结果' },
  { id: 'handler', label: '跟单员' },
  { id: 'salesperson', label: '业务员' },
  { id: 'quoter', label: '报价员' },
  { id: 'purchaser', label: '采购员' },
  { id: 'supplier', label: '供应商' },
  { id: 'laborFlow', label: '需工费审核' },
  { id: 'supplierUnitPrice', label: '供应商参考价' },
  { id: 'gramWeight', label: '克重' },
  { id: 'castingWeight', label: '倒模重量' },
  { id: 'importedTotal', label: '旧表参考合计' },
  { id: 'customerLogos', label: 'LOGO图' },
  { id: 'dxfFiles', label: 'DXF图纸' },
  { id: 'packagingImages', label: '包装图' },
  { id: 'cadImages', label: 'CAD图' },
  { id: 'sampleImages', label: '产品影像' },
  { id: 'moldImages', label: '版种影像' },
  { id: 'finalConfirmationImages', label: '合同确认图' },
  { id: 'createMethod', label: '创建方式' },
  { id: 'createdAt', label: '创建时间' },
  { id: 'updatedAt', label: '更新时间' },
  ...PRODUCTION_TIMELINESS_EXPORT_FIELDS,
  { id: 'recordId', label: '单据编号' },
] as const

export type ProductionCustomExportFieldId = (typeof PRODUCTION_CUSTOM_EXPORT_FIELDS)[number]['id']

const fieldLabels = new Map(PRODUCTION_CUSTOM_EXPORT_FIELDS.map((field) => [field.id, field.label]))

export function canUseProductionCustomExport(roles: Iterable<string>) {
  const assigned = new Set(roles)
  return ['super_admin', 'sales', 'order_follower', 'design_dev', 'quoter', 'production_closer', 'production_reader', 'workspace_reader', 'workspace_editor']
    .some((role) => assigned.has(role))
}

export function productionCustomExportFields(canSeeSupplier: boolean, canSeeConfirmedLaborFee = canSeeSupplier) {
  return PRODUCTION_CUSTOM_EXPORT_FIELDS.filter((field) => productionListFieldVisible(field.id, canSeeSupplier, canSeeConfirmedLaborFee))
}

export function productionCustomExportLabel(id: string) {
  return fieldLabels.get(id as ProductionCustomExportFieldId) ?? id
}

export function normalizeProductionCustomExportFields(fields: readonly string[], canSeeSupplier: boolean, canSeeConfirmedLaborFee = canSeeSupplier) {
  const allowed = new Set(productionCustomExportFields(canSeeSupplier, canSeeConfirmedLaborFee).map((field) => field.id))
  const result: ProductionCustomExportFieldId[] = []
  for (const field of fields) {
    if (!allowed.has(field as ProductionCustomExportFieldId) || result.includes(field as ProductionCustomExportFieldId)) continue
    result.push(field as ProductionCustomExportFieldId)
  }
  return result
}

/** First export uses the current view. An empty view falls back to every field the account can see. */
export function initialProductionCustomExportFields(visibleIds: readonly string[], canSeeSupplier: boolean, canSeeConfirmedLaborFee = canSeeSupplier) {
  const visible = normalizeProductionCustomExportFields(visibleIds, canSeeSupplier, canSeeConfirmedLaborFee)
  return visible.length ? visible : productionCustomExportFields(canSeeSupplier, canSeeConfirmedLaborFee).map((field) => field.id)
}

export function arrangeProductionCustomExportFields(selectedIds: readonly string[], canSeeSupplier: boolean, canSeeConfirmedLaborFee = canSeeSupplier) {
  const selected = normalizeProductionCustomExportFields(selectedIds, canSeeSupplier, canSeeConfirmedLaborFee)
  const selectedSet = new Set<string>(selected)
  const catalog = productionCustomExportFields(canSeeSupplier, canSeeConfirmedLaborFee).map((field) => field.id)
  return { selected, order: [...selected, ...catalog.filter((id) => !selectedSet.has(id))] }
}

export function moveProductionCustomExportField(order: readonly string[], source: string, target: string, placeAfter: boolean) {
  if (!source || source === target || !order.includes(source) || !order.includes(target)) return [...order]
  const next = order.filter((id) => id !== source)
  const index = next.indexOf(target)
  next.splice(placeAfter ? index + 1 : index, 0, source)
  return next
}

export function sameProductionCustomExportFields(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index])
}
