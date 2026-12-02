export function productionSupplierDetailsMissing(orderType: string | null | undefined, payload: Record<string, unknown>) {
  if (orderType !== '样品' && orderType !== '大货') return true
  const quantity = payload.orderQuantity
  if (typeof quantity !== 'number' && typeof quantity !== 'string') return true
  if (typeof quantity === 'string' && !quantity.trim()) return true
  if (!Number.isFinite(Number(quantity)) || Number(quantity) < 0) return true
  return payload.workflowChoicesDeferred === true && (typeof payload.needsProductImages !== 'boolean'
    || orderType === '大货' && typeof payload.needsMold !== 'boolean')
}
