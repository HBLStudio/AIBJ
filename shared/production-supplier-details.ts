import { productionPayloadBoolean } from './production-payload-values.js'

export function productionSupplierDetailsMissing(orderType: string | null | undefined, payload: Record<string, unknown>) {
  return productionSupplierDetailsMissingFields(orderType, payload).length > 0
}

export function productionSupplierDetailsMissingFields(orderType: string | null | undefined, payload: Record<string, unknown>) {
  const missing: string[] = []
  if (orderType !== '样品' && orderType !== '大货') missing.push('订单类型')
  const quantity = payload.orderQuantity
  if ((typeof quantity !== 'number' && typeof quantity !== 'string')
    || typeof quantity === 'string' && !quantity.trim()
    || !Number.isFinite(Number(quantity)) || Number(quantity) < 0) missing.push('下单数量')
  const deferred = productionPayloadBoolean(payload, 'workflowChoicesDeferred') === true
  if (deferred && productionPayloadBoolean(payload, 'needsProductImages') === undefined) missing.push('是否需要提供产品影像')
  if (deferred && orderType === '大货' && productionPayloadBoolean(payload, 'needsMold') === undefined) missing.push('需要确认版种')
  return missing
}
