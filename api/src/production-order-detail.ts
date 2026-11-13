import { normalizeProductionStatus } from '../../shared/production-workspace-views.js'
import { productionFollowerFieldsEditableBeforeLabor } from '../../shared/production-field-editing.js'
import { productionPayloadObject, textField } from './production-order-fields.js'

export function productionDetailPayloadForRole(value: unknown, canSeeSupplier: boolean, canSeeFollowerSku = canSeeSupplier, canSeeConfirmedLaborFee = canSeeSupplier) {
  const payload = value && typeof value === 'object' && !Array.isArray(value)
    ? { ...value as Record<string, unknown> }
    : {}
  if (!canSeeSupplier) {
    delete payload.supplier
    delete payload.purchaserUnionId
    delete payload.purchaserName
    delete payload.supplierUnitPrice
    delete payload.confirmedLaborFee
    delete payload.supplierNote
    delete payload.importedTotal
  }
  if (!canSeeFollowerSku) delete payload.followerSku
  if (!canSeeSupplier || !canSeeConfirmedLaborFee) {
    delete payload.confirmedLaborFee
    if (payload.fields && typeof payload.fields === 'object' && !Array.isArray(payload.fields)) {
      const fields = { ...payload.fields as Record<string, unknown> }
      delete fields.confirmedLaborFee
      delete fields.确认工费
      payload.fields = fields
    }
  }
  return payload
}

function followerFieldText(payload: Record<string, unknown>, key: 'followerSku' | 'followerRequirements', legacyKey: string) {
  if (payload.designSourceSync === true && Object.hasOwn(payload, key)) return textField(payload[key])
  const direct = textField(payload[key])
  if (direct) return direct
  const fields = payload.fields && typeof payload.fields === 'object' && !Array.isArray(payload.fields)
    ? payload.fields as Record<string, unknown>
    : {}
  return textField(fields[legacyKey])
}

export function assertProductionFollowerFieldsRequired(payload: unknown) {
  const record = productionPayloadObject(payload)
  if (!followerFieldText(record, 'followerSku', 'SKU(跟单提供)')) {
    throw Object.assign(new Error('production_order_follower_sku_required'), { statusCode: 400 })
  }
  if (!followerFieldText(record, 'followerRequirements', '生产要求（跟单填写）')) {
    throw Object.assign(new Error('production_order_follower_requirements_required'), { statusCode: 400 })
  }
}

export function productionDetailFieldPermissions(input: {
  salesPolicy: boolean
  followerPolicy: boolean
  isSuperAdmin: boolean
  isSalesOwner: boolean
  isAssignedFollower: boolean
  sameOwnerFollower?: boolean
  workspaceEditor?: boolean
  workflowStatus: string | null
}) {
  const sameOwnerFollower = input.sameOwnerFollower ?? (input.isSalesOwner && input.isAssignedFollower)
  return {
    canEditSalesFields: input.salesPolicy && (input.workspaceEditor || (input.isSuperAdmin || input.isSalesOwner) && (sameOwnerFollower || input.workflowStatus === '待指派跟单员')),
    canEditFollowerFields: input.followerPolicy && (input.workspaceEditor || (input.isSuperAdmin || input.isAssignedFollower) && (sameOwnerFollower || productionFollowerFieldsEditableBeforeLabor(input.workflowStatus))),
  }
}

export function assertProductionFieldsEditable(
  permissions: ReturnType<typeof productionDetailFieldPermissions>,
  hasSalesFields: boolean,
  hasFollowerFields: boolean,
) {
  if (hasSalesFields && !permissions.canEditSalesFields) {
    throw Object.assign(new Error('production_order_sales_fields_locked'), { statusCode: 409 })
  }
  if (hasFollowerFields && !permissions.canEditFollowerFields) {
    throw Object.assign(new Error('production_order_follower_fields_locked'), { statusCode: 409 })
  }
}

export type ProductionAttachmentSlot = 'cadImages' | 'sampleImages' | 'moldImages' | 'productImages' | 'customerLogos' | 'dxfFiles' | 'finalConfirmationImages'

export function productionDetailActionCapabilities(input: {
  isSuperAdmin: boolean
  isSalesOwner: boolean
  isAssignedFollower: boolean
}) {
  return {
    canSales: input.isSuperAdmin || input.isSalesOwner,
    canFollow: input.isSuperAdmin || input.isAssignedFollower,
  }
}

export function assertProductionAttachmentsEditable(input: {
  salesPolicy?: boolean
  followerPolicy: boolean
  isSuperAdmin: boolean
  isSalesOwner?: boolean
  isAssignedFollower: boolean
  sameOwnerFollower?: boolean
  workspaceEditor?: boolean
  workflowStatus: string | null
}, slots: Iterable<ProductionAttachmentSlot>) {
  const status = normalizeProductionStatus(input.workflowStatus ?? '')
  const sameOwnerFollower = input.sameOwnerFollower ?? Boolean(input.isSalesOwner && input.isAssignedFollower)
  const canFollowerUpload = input.followerPolicy && (input.isSuperAdmin || input.isAssignedFollower)
  const canSalesUpload = input.salesPolicy && (input.isSuperAdmin || input.isSalesOwner)
  const allowed = new Set<ProductionAttachmentSlot>()
  if (input.workspaceEditor) {
    if (input.salesPolicy) for (const slot of ['productImages', 'customerLogos', 'dxfFiles'] as const) allowed.add(slot)
    if (input.followerPolicy) for (const slot of ['cadImages', 'finalConfirmationImages'] as const) allowed.add(slot)
  }
  if (canFollowerUpload) allowed.add('finalConfirmationImages')
  if ((sameOwnerFollower || status === '待指派跟单员') && canSalesUpload) {
    allowed.add('productImages')
    allowed.add('customerLogos')
    allowed.add('dxfFiles')
  }
  if ((sameOwnerFollower || productionFollowerFieldsEditableBeforeLabor(status)) && canFollowerUpload) allowed.add('cadImages')
  if (status === '待提交样品图' && canFollowerUpload) allowed.add('sampleImages')
  if (status === '待提交模具影像' && canFollowerUpload) allowed.add('moldImages')
  for (const slot of slots) {
    if (!allowed.has(slot)) throw Object.assign(new Error('production_order_attachment_locked'), { statusCode: 409 })
  }
}
