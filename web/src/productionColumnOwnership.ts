export const productionSalesEditableFields = new Set(['style', 'material', 'gramWeight', 'castingWeight', 'businessSku', 'mabangOrder', 'productionRequirements', 'expectedQuantity', 'salePrice', 'saleCurrency', 'customerVersionFee', 'quoteDetails', 'remark'])
export const productionAssignmentEditableFields = new Set(['orderType', 'urgency', 'orderQuantity', 'needsCadConfirmation', 'needsProductImages', 'needsMold'])
export const productionSalesUploadFields = new Set(['image', 'customerLogos', 'dxfFiles'])

export const productionColumnOwnershipLabels = {
  sales: '业务员可编辑',
  follower: '跟单员可编辑',
  readonly: '双方均不可编辑',
} as const

export function productionColumnOwnership(field: string): keyof typeof productionColumnOwnershipLabels {
  if (productionSalesEditableFields.has(field) || productionAssignmentEditableFields.has(field) || productionSalesUploadFields.has(field) || field === 'handler') return 'sales'
  if (['followerSku', 'followerRequirements', 'aiGeneratedSku', 'cadImages', 'finalConfirmationImages', 'supplier', 'quoter', 'laborFlow'].includes(field)) return 'follower'
  return 'readonly'
}

export function productionColumnHeaderClassName(field: { id: string }) {
  return 'production-header-' + productionColumnOwnership(field.id)
}

export function productionWorkflowOwnership(view: string): keyof typeof productionColumnOwnershipLabels {
  if (['assign', 'cad', 'sample', 'mold_confirm'].includes(view)) return 'sales'
  if (['cad_submit', 'supplier', 'mold_media', 'product_media', 'remake', 'pause_pending', 'resume_pending', 'void_pending'].includes(view)) return 'follower'
  return 'readonly'
}
