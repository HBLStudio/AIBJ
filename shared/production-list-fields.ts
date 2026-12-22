/** Production-list scalar and attachment fields, never an unrestricted raw payload. */
export const productionListTextFields = ['urgency', 'style', 'material', 'quoteDetails', 'remark', 'supplierNote', 'importedTotal', 'laborFlow', 'aiGeneratedSku'] as const
export const productionListNumberFields = ['orderQuantity', 'expectedQuantity', 'customerVersionFee', 'supplierUnitPrice', 'gramWeight', 'castingWeight'] as const
export const productionListBooleanFields = ['needsCadConfirmation', 'needsProductImages', 'needsMold'] as const
export const productionListAttachmentFields = ['customerLogos', 'dxfFiles', 'packagingImages', 'cadImages', 'sampleImages', 'moldImages', 'finalConfirmationImages'] as const
export const productionListRestrictedFields: ReadonlySet<string> = new Set(['supplier', 'supplierUnitPrice', 'confirmedLaborFee', 'supplierNote', 'importedTotal'])

export function canSeeProductionConfirmedLaborFee(roles: Iterable<string>) {
  const assigned = new Set(roles)
  return assigned.has('super_admin') || assigned.has('quoter') && !assigned.has('sales')
}

export function productionListFieldVisible(field: string, canSeeSupplier: boolean, _canSeeConfirmedLaborFee = canSeeSupplier) {
  // Retired from production lists and exports; historical detail/history access remains separate.
  return field !== 'confirmedLaborFee' && field !== 'supplierNote' && (canSeeSupplier || !productionListRestrictedFields.has(field))
}

export type ProductionListExtraValues = Partial<Record<(typeof productionListTextFields)[number] | (typeof productionListNumberFields)[number], string | null>>
  & Partial<Record<(typeof productionListBooleanFields)[number], boolean | null>>
