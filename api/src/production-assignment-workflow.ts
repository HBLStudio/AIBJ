import { productionPayloadBoolean } from '../../shared/production-payload-values.js'

type WorkflowInput = { orderType?: string; needsCadConfirmation?: boolean; needsProductImages?: boolean; needsMold?: boolean }

/** Only call after verifying the order is still at its initial assignment stage. */
export function updateProductionAssignmentWorkflow(payload: Record<string, unknown>, input: WorkflowInput) {
  if (productionPayloadBoolean(payload, 'workflowChoicesDeferred') === true) {
    if (typeof input.needsCadConfirmation !== 'boolean') throw Object.assign(new Error('production_order_needs_cad_confirmation_required'), { statusCode: 400 })
    if (typeof input.needsProductImages !== 'boolean') throw Object.assign(new Error('production_order_needs_product_images_required'), { statusCode: 400 })
    if (input.orderType === '大货' && typeof input.needsMold !== 'boolean') throw Object.assign(new Error('production_order_needs_mold_required'), { statusCode: 400 })
  }
  if (typeof input.needsCadConfirmation === 'boolean') payload.needsCadConfirmation = input.needsCadConfirmation
  if (typeof input.needsProductImages === 'boolean') payload.needsProductImages = input.needsProductImages
  if (input.orderType === '样品') payload.needsMold = false
  else if (typeof input.needsMold === 'boolean') payload.needsMold = input.needsMold
  if (productionPayloadBoolean(payload, 'workflowChoicesDeferred') === true) delete payload.workflowChoicesDeferred
}
