export const PRODUCTION_CREATION_ROLES = [
  { code: 'sales', label: '业务员' },
  { code: 'design_dev', label: '设计开发' },
  { code: 'quoter', label: '报价员' },
] as const
export type ProductionCreationRole = (typeof PRODUCTION_CREATION_ROLES)[number]['code']

export function productionCreationRoles(roles: Iterable<string>): ProductionCreationRole[] {
  const assigned = new Set(roles)
  return PRODUCTION_CREATION_ROLES.filter(({ code }) => assigned.has('super_admin') || assigned.has(code)).map(({ code }) => code)
}

/** Omitted identities are supported only for legacy clients with one effective identity. */
export function resolveProductionCreationRole(roles: Iterable<string>, requested: unknown): ProductionCreationRole | null {
  const assigned = new Set(roles)
  const allowed = productionCreationRoles(assigned)
  if (requested === undefined && assigned.size === 1 && assigned.has('super_admin')) return 'sales'
  if (requested === undefined) return allowed.length === 1 ? allowed[0]! : null
  return allowed.includes(requested as ProductionCreationRole) ? requested as ProductionCreationRole : null
}

export const productionCreationAttachmentSlots = {
  sales: ['productImages', 'customerLogos', 'dxfFiles'],
  design_dev: ['productImages', 'packagingImages'],
  quoter: ['productImages', 'cadImages'],
} as const

export const productionCreationExtraFields = {
  sales: ['mabangOrder', 'expectedQuantity', 'salePrice', 'saleCurrency', 'customerVersionFee', 'quoteDetails', 'remark'],
  design_dev: ['supplier', 'supplierUnitPrice', 'supplierNote', 'gramWeight', 'importedTotal'],
  quoter: ['supplier', 'confirmedLaborFee', 'castingWeight', 'remark'],
} as const
