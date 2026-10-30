/** Production-list scalar and attachment fields, never an unrestricted raw payload. */
export const productionListTextFields = ['urgency', 'style', 'material', 'quoteDetails', 'remark', 'supplierNote', 'importedTotal', 'laborFlow'] as const
export const productionListNumberFields = ['orderQuantity', 'expectedQuantity', 'customerVersionFee', 'supplierUnitPrice', 'confirmedLaborFee', 'gramWeight', 'castingWeight'] as const
export const productionListBooleanFields = ['needsCadConfirmation', 'needsMold'] as const
export const productionListAttachmentFields = ['customerLogos', 'dxfFiles', 'packagingImages', 'cadImages', 'sampleImages', 'moldImages', 'finalConfirmationImages'] as const
export const productionListRestrictedFields: ReadonlySet<string> = new Set(['supplier', 'supplierUnitPrice', 'confirmedLaborFee', 'supplierNote', 'importedTotal'])

export function canSeeProductionConfirmedLaborFee(roles: Iterable<string>) {
  const assigned = new Set(roles)
  return assigned.has('super_admin') || assigned.has('quoter') && !assigned.has('sales')
}

export function productionListFieldVisible(field: string, canSeeSupplier: boolean, canSeeConfirmedLaborFee = canSeeSupplier) {
  return (canSeeSupplier || !productionListRestrictedFields.has(field)) && (field !== 'confirmedLaborFee' || canSeeConfirmedLaborFee)
}

export type ProductionListExtraValues = Partial<Record<(typeof productionListTextFields)[number] | (typeof productionListNumberFields)[number], string | null>>
  & Partial<Record<(typeof productionListBooleanFields)[number], boolean | null>>
