import { displayProductionOrderType, firstAssignedPerson, payloadFieldText, payloadFields } from './new-quote-fields.js'

// Match the saved Feishu route below, including an increase awaiting first sync.
export const bitableLaborSourceSql = `(NULLIF(aibj_trim_identity(pq.feishu_record_id), '') IS NOT NULL
  OR COALESCE(pq.payload #>> '{source,increase_sync_target}', '') = 'feishu')`

export function laborIncreaseSyncsToFeishu(quote: { feishu_record_id?: string | null; payload: unknown }) {
  if (quote.feishu_record_id?.trim()) return true
  const payload = objectValue(quote.payload)
  // Retain the route of an external copy while its first synchronization is pending.
  return objectValue(payload.source).increase_sync_target === 'feishu'
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}

export function increaseProductionFallback(payload: unknown, supplierName: string) {
  const fields = payloadFields(payload)
  const salesperson = firstAssignedPerson(fields.业务员)
  const follower = firstAssignedPerson(fields.跟单员)
  return {
    sku: payloadFieldText(fields.SKU) ?? '',
    followerSku: payloadFieldText(fields.SKU) ?? '',
    productionRequirements: payloadFieldText(fields.生产要求) ?? '',
    followerRequirements: payloadFieldText(fields.生产要求) ?? '',
    orderQuantity: Object.hasOwn(fields, '下单数量') ? fields.下单数量 ?? '' : fields.数量 ?? '',
    supplier: supplierName,
    material: payloadFieldText(fields.材质) ?? '',
    style: payloadFieldText(fields.款式) ?? '',
    remark: fields.业务备注 ?? '',
    orderType: displayProductionOrderType(fields.订单类型),
    salespersonUnionId: salesperson?.unionId ?? null,
    handlerId: follower?.unionId ?? null,
    productImages: Array.isArray(fields.产品图) ? fields.产品图 : [],
    cadImages: Array.isArray(fields.CAD图) ? fields.CAD图 : [],
    customerLogos: Array.isArray(fields.LOGO图) ? fields.LOGO图 : [],
    finalConfirmationImages: Array.isArray(fields.最终确认图片) ? fields.最终确认图片 : [],
  }
}
