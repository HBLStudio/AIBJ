import { productionNeedsCadConfirmation } from '../../shared/production-entry'

export function assignmentWorkflowValues(value: unknown) {
  const payload = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  if (payload.workflowChoicesDeferred === true) return {
    ...(typeof payload.needsCadConfirmation === 'boolean' ? { needsCadConfirmation: payload.needsCadConfirmation } : {}),
    ...(typeof payload.needsProductImages === 'boolean' ? { needsProductImages: payload.needsProductImages } : {}),
    ...(typeof payload.needsMold === 'boolean' ? { needsMold: payload.needsMold } : {}),
  }
  return { needsCadConfirmation: productionNeedsCadConfirmation(payload), needsProductImages: payload.needsProductImages !== false, needsMold: payload.needsMold === true }
}
