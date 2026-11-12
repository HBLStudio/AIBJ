import { productionDesignSyncActive } from '../../shared/production-design-sync.js'
import { productionPayloadObject, productionUpdateFields, textField } from './production-order-fields.js'

export { productionDesignSyncActive }

export function assertProductionSyncTargetsReadonly(active: boolean, input: {
  followerSku?: string; followerRequirements?: string
  uploadedFiles: Array<{ slot: string }>; removeAttachments?: Array<{ slot: string }>
  attachmentModes?: Record<string, unknown>
}) {
  if (active && (input.followerSku !== undefined || input.followerRequirements !== undefined
    || input.uploadedFiles.some(file => file.slot === 'finalConfirmationImages')
    || input.removeAttachments?.some(file => file.slot === 'finalConfirmationImages')
    || Object.hasOwn(input.attachmentModes ?? {}, 'finalConfirmationImages'))) {
    throw Object.assign(new Error('production_order_synced_fields_readonly'), { statusCode: 409 })
  }
}

/** Mutate only the transaction's new payload; explicit empty sources never fall back. */
export function syncProductionDesignSources(payload: Record<string, unknown>, active: boolean, businessSku?: string | null) {
  if (!active) return {}
  const fields = productionPayloadObject(payload.fields)
  const sku = Object.hasOwn(payload, 'sku') ? textField(payload.sku) : businessSku ?? textField(fields['SKU(业务提供)'])
  const requirements = Object.hasOwn(payload, 'productionRequirements') ? textField(payload.productionRequirements) : textField(fields['生产要求(业务填写)'])
  const images = Object.hasOwn(payload, 'cadImages') ? payload.cadImages : fields.CAD图
  payload.followerSku = sku
  payload.followerRequirements = requirements
  payload.finalConfirmationImages = Array.isArray(images) ? structuredClone(images) : []
  const patch = { ...productionUpdateFields({ followerSku: sku, followerRequirements: requirements }), 最终确认图片: payload.finalConfirmationImages }
  payload.fields = { ...fields, ...patch, finalConfirmationImages: payload.finalConfirmationImages }
  return patch
}
