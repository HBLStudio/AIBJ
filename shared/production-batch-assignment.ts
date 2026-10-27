import { isProductionOrderType } from './production-order-workflow.js'

export const MAX_BATCH_ASSIGNMENT = 100

export function productionBatchAssignmentMissing(orderType: string | null, payload: Record<string, unknown>) {
  const missing: string[] = []
  if (!orderType || !isProductionOrderType(orderType)) missing.push('订单类型')
  const value = payload.orderQuantity
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '' || !Number.isFinite(Number(value)) || Number(value) < 0) missing.push('下单数量')
  if (payload.workflowChoicesDeferred === true) {
    if (typeof payload.needsCadConfirmation !== 'boolean') missing.push('是否确认 CAD')
    if (orderType === '大货' && typeof payload.needsMold !== 'boolean') missing.push('是否确认模具')
  }
  return missing
}
