/** Creation inputs exposed as read-only production-list columns, not a raw payload. */
export const productionListTextFields = ['urgency', 'style', 'material', 'quoteDetails', 'remark', 'supplierNote', 'importedTotal', 'laborFlow'] as const
export const productionListNumberFields = ['orderQuantity', 'expectedQuantity', 'customerVersionFee', 'supplierUnitPrice', 'confirmedLaborFee', 'gramWeight', 'castingWeight'] as const
export const productionListBooleanFields = ['needsCadConfirmation', 'needsMold'] as const
export const productionListAttachmentFields = ['customerLogos', 'dxfFiles', 'packagingImages', 'cadImages', 'finalConfirmationImages'] as const
export const productionListRestrictedFields: ReadonlySet<string> = new Set(['supplier', 'supplierUnitPrice', 'confirmedLaborFee', 'supplierNote', 'importedTotal'])

export type ProductionListExtraValues = Partial<Record<(typeof productionListTextFields)[number] | (typeof productionListNumberFields)[number], string | null>>
  & Partial<Record<(typeof productionListBooleanFields)[number], boolean | null>>
