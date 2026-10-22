export function productionDetailPayloadForRole(value: unknown, canSeeSupplier: boolean, canSeeFollowerSku = canSeeSupplier) {
  const payload = value && typeof value === 'object' && !Array.isArray(value)
    ? { ...value as Record<string, unknown> }
    : {}
  if (!canSeeSupplier) {
    delete payload.supplier
    delete payload.purchaserUnionId
    delete payload.purchaserName
  }
  if (!canSeeFollowerSku) delete payload.followerSku
  return payload
}

export function productionDetailFieldPermissions(input: {
  salesPolicy: boolean
  followerPolicy: boolean
  isSuperAdmin: boolean
  isSalesOwner: boolean
  isAssignedFollower: boolean
  workflowStatus: string | null
}) {
  return {
    canEditSalesFields: input.salesPolicy && (input.isSuperAdmin || (input.isSalesOwner && input.workflowStatus === '待指派跟单员')),
    canEditFollowerFields: input.followerPolicy && (input.isSuperAdmin || (input.isAssignedFollower && input.workflowStatus === '待确认供应商')),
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

export type ProductionAttachmentSlot = 'cadImages' | 'sampleImages'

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
  followerPolicy: boolean
  isSuperAdmin: boolean
  isAssignedFollower: boolean
  workflowStatus: string | null
}, slots: Iterable<ProductionAttachmentSlot>) {
  const allowed = input.followerPolicy && (input.isSuperAdmin || input.isAssignedFollower)
    ? input.workflowStatus === '待提交CAD'
      ? new Set<ProductionAttachmentSlot>(['cadImages'])
      : input.workflowStatus === '待提交样品图'
        ? new Set<ProductionAttachmentSlot>(['sampleImages'])
        : new Set<ProductionAttachmentSlot>()
    : new Set<ProductionAttachmentSlot>()
  for (const slot of slots) {
    if (!allowed.has(slot)) throw Object.assign(new Error('production_order_attachment_locked'), { statusCode: 409 })
  }
}
