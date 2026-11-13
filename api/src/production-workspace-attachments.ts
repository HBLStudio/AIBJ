import type { ProductionAttachmentSlot as Slot } from './production-order-detail.js'
import type { AttachmentModes } from './production-attachment-mutations.js'
import { listProductionImages, productionFinalConfirmationImageSource } from './production-order-fields.js'

export type AttachmentRemoval = { slot: 'cadImages' | 'productImages' | 'customerLogos' | 'dxfFiles' | 'finalConfirmationImages'; fileToken: string }

function payloadRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}

export function mergeProductionWorkspaceAttachments(
  payload: Record<string, unknown>,
  uploadedMeta: Partial<Record<Slot, Array<Record<string, unknown>>>>,
  modes?: AttachmentModes,
) {
  const existingCadImages = Array.isArray(payload.cadImages) ? payload.cadImages : []
  const existingSampleImages = Array.isArray(payload.sampleImages) ? payload.sampleImages : []
  const existingMoldImages = Array.isArray(payload.moldImages) ? payload.moldImages : []
  return {
    ...payload,
    ...(uploadedMeta.productImages?.length ? { productImages: [...existingAssignmentAttachments(payload, 'productImages'), ...uploadedMeta.productImages] } : {}),
    // Legacy CAD uploads replace the old version; explicit paste can append.
    cadImages: uploadedMeta.cadImages?.length
      ? modes?.cadImages === 'append' ? [...existingCadImages, ...uploadedMeta.cadImages] : uploadedMeta.cadImages
      : existingCadImages,
    sampleImages: [...existingSampleImages, ...(uploadedMeta.sampleImages ?? [])],
    moldImages: [...existingMoldImages, ...(uploadedMeta.moldImages ?? [])],
    finalConfirmationImages: [...productionFinalConfirmationImageSource(payload), ...(uploadedMeta.finalConfirmationImages ?? [])],
    customerLogos: [...existingAssignmentAttachments(payload, 'customerLogos'), ...(uploadedMeta.customerLogos ?? [])],
    dxfFiles: [...existingAssignmentAttachments(payload, 'dxfFiles'), ...(uploadedMeta.dxfFiles ?? [])],
  }
}

export function existingAssignmentAttachments(payload: Record<string, unknown>, slot: 'productImages' | 'customerLogos' | 'dxfFiles'): unknown[] {
  const local = payload[slot]
  const fields = payloadRecord(payload.fields)
  const remote = slot === 'productImages' ? fields.产品图片 ?? fields.产品图 : fields[slot === 'customerLogos' ? '客户logo' : '镭射DXF文件']
  return Array.isArray(local) && local.length ? local : Array.isArray(remote) ? remote : []
}

export function attachmentReferenceToken(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const displayed = listProductionImages('', [value], '')[0]?.fileToken
  if (displayed) return displayed
  const row = value as Record<string, unknown>
  // Retain deletion compatibility for old references not shown by the UI.
  return typeof row.fileToken === 'string' && row.fileToken.trim() ? row.fileToken.trim() : null
}

export function removeProductionWorkspaceAttachments(payload: Record<string, unknown>, removals: AttachmentRemoval[]) {
  const next = { ...payload }
  const fields = payloadRecord(payload.fields)
  const removedBySlot: Partial<Record<Slot, unknown[]>> = {}
  const grouped = new Map<Slot, Set<string>>()
  for (const { slot, fileToken } of removals) {
    const tokens = grouped.get(slot) ?? new Set<string>()
    tokens.add(fileToken)
    grouped.set(slot, tokens)
  }
  for (const [slot, tokens] of grouped) {
    const current = slot === 'productImages' || slot === 'customerLogos' || slot === 'dxfFiles'
      ? existingAssignmentAttachments(payload, slot)
      : slot === 'finalConfirmationImages' ? productionFinalConfirmationImageSource(payload)
      : slot === 'cadImages' && (!Array.isArray(payload.cadImages) || !payload.cadImages.length) && Array.isArray(fields.CAD图) ? fields.CAD图
      : Array.isArray(payload[slot]) ? payload[slot] as unknown[] : []
    const removed = current.filter((item) => { const token = attachmentReferenceToken(item); return token !== null && tokens.has(token) })
    if (removed.length !== tokens.size) throw Object.assign(new Error('production_order_attachment_missing'), { statusCode: 409 })
    const remaining = current.filter((item) => { const token = attachmentReferenceToken(item); return token === null || !tokens.has(token) })
    next[slot] = remaining
    removedBySlot[slot] = removed
    const fieldNames: Partial<Record<Slot, string[]>> = {
      productImages: ['产品图片', '产品图'], customerLogos: ['客户logo'], dxfFiles: ['镭射DXF文件'], cadImages: ['CAD图'], finalConfirmationImages: ['finalConfirmationImages', '最终确认图片'],
    }
    for (const name of fieldNames[slot] ?? []) fields[name] = remaining
  }
  if (grouped.size) next.fields = fields
  return { payload: next, removedBySlot }
}
