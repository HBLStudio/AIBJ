import { productionDesignSyncActive } from './production-design-sync.js'
import { productionPayloadObject } from './production-order-fields.js'

/** Assigned business identity, independent of the viewer, creator or selected role. */
export function productionFinalFromCadSql(alias = 'po') {
  return `(${alias}.payload->>'designSourceSync' = 'true' AND ${alias}.salesperson_union_id = COALESCE(${alias}.handler_union_id, NULLIF(${alias}.payload->>'handlerId', '')) OR EXISTS (
    SELECT 1 FROM users design_sales
    JOIN role_assignments design_role ON design_role.user_id = design_sales.id AND design_role.is_active = true
    JOIN roles design_identity ON design_identity.id = design_role.role_id AND design_identity.code = 'design_dev'
    WHERE design_sales.feishu_union_id = ${alias}.salesperson_union_id AND design_sales.is_active = true
  )) IS TRUE`
}

export function productionFinalCadActive(row: { final_confirmation_from_cad?: boolean; salesperson_union_id?: string | null; handler_union_id?: string | null }, payload: Record<string, unknown>) {
  return row.final_confirmation_from_cad === true || productionDesignSyncActive(payload, row.salesperson_union_id,
    row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null))
}

export function productionCadSource(payload: Record<string, unknown>): unknown[] {
  const images = Object.hasOwn(payload, 'cadImages') ? payload.cadImages : productionPayloadObject(payload.fields).CAD图
  return Array.isArray(images) ? structuredClone(images) : []
}

/** Called on a transaction's new payload, before supplier validation and downstream creation. */
export function syncProductionFinalCad(payload: Record<string, unknown>, active: boolean) {
  if (!active) return {}
  payload.finalConfirmationImages = productionCadSource(payload)
  payload.fields = { ...productionPayloadObject(payload.fields), 最终确认图片: payload.finalConfirmationImages,
    finalConfirmationImages: payload.finalConfirmationImages }
  return { 最终确认图片: payload.finalConfirmationImages }
}

export function productionFinalCadReadPayload(value: unknown, active: boolean) {
  const payload = structuredClone(productionPayloadObject(value))
  if (active) {
    payload.finalConfirmationFromCad = true
    payload.cadImages = productionCadSource(payload)
    syncProductionFinalCad(payload, true)
  }
  return payload
}

export function assertProductionFinalCadReadonly(active: boolean, input: {
  uploadedFiles: Array<{ slot: string }>; removeAttachments?: Array<{ slot: string }>; attachmentModes?: Record<string, unknown>
}) {
  if (active && (input.uploadedFiles.some(file => file.slot === 'finalConfirmationImages')
    || input.removeAttachments?.some(file => file.slot === 'finalConfirmationImages')
    || Object.hasOwn(input.attachmentModes ?? {}, 'finalConfirmationImages'))) {
    throw Object.assign(new Error('production_order_final_confirmation_from_cad_readonly'), { statusCode: 409 })
  }
}
