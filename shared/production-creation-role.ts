export const PRODUCTION_CREATION_ROLES = [
  { code: 'sales', label: '业务员' },
  { code: 'design_dev', label: '设计开发' },
  { code: 'quoter', label: '报价员' },
] as const
export type ProductionCreationRole = (typeof PRODUCTION_CREATION_ROLES)[number]['code']

/** Design and quoter entry now creates a local labor record from the labor workspace. */
export function productionWorkspaceCreationRoles(roles: Iterable<string>, authorizedRoles?: Iterable<string>): ProductionCreationRole[] {
  return productionCreationRoles(roles, authorizedRoles).filter((role) => role === 'sales')
}

export function productionCreationRoles(roles: Iterable<string>, authorizedRoles?: Iterable<string>): ProductionCreationRole[] {
  const assigned = new Set(roles)
  const authorized = authorizedRoles ? new Set(authorizedRoles) : null
  const designOnly = assigned.has('design_dev') && !assigned.has('super_admin')
  return PRODUCTION_CREATION_ROLES.filter(({ code }) =>
    (designOnly ? code === 'design_dev' : assigned.has('super_admin') || assigned.has(code))
    && (!authorized || authorized.has('super_admin') || authorized.has(code))).map(({ code }) => code)
}

/** Omitted identities are supported only for legacy clients with one effective identity. */
export function resolveProductionCreationRole(roles: Iterable<string>, requested: unknown, authorizedRoles?: Iterable<string>): ProductionCreationRole | null {
  const assigned = new Set(roles)
  const allowed = productionCreationRoles(assigned, authorizedRoles)
  if (requested === undefined && assigned.size === 1 && assigned.has('super_admin') && allowed.includes('sales')) return 'sales'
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
