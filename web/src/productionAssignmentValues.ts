import { productionNeedsCadConfirmation } from '../../shared/production-entry'
import { productionPayloadBoolean } from '../../shared/production-payload-values'

export function assignmentWorkflowValues(value: unknown) {
  const payload = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const needsCadConfirmation = productionPayloadBoolean(payload, 'needsCadConfirmation')
  const needsProductImages = productionPayloadBoolean(payload, 'needsProductImages')
  const needsMold = productionPayloadBoolean(payload, 'needsMold')
  if (productionPayloadBoolean(payload, 'workflowChoicesDeferred') === true) return {
    ...(needsCadConfirmation !== undefined ? { needsCadConfirmation } : {}),
    ...(needsProductImages !== undefined ? { needsProductImages } : {}),
    ...(needsMold !== undefined ? { needsMold } : {}),
  }
  return { needsCadConfirmation: productionNeedsCadConfirmation(payload), needsProductImages: needsProductImages !== false, needsMold: needsMold === true }
}
