/** Production ownership actions are shared; only the initial workflow differs. */
import { productionPayloadBoolean } from './production-payload-values.js'

export function hasProductionOwnerRole(roles: Iterable<string>) {
  const assigned = new Set(roles)
  return ['super_admin', 'sales', 'design_dev', 'quoter'].some((role) => assigned.has(role))
}

export function productionLaborEntryRole(roles: Iterable<string>): 'design_dev' | 'quoter' | null {
  const assigned = new Set(roles)
  if (assigned.has('design_dev')) return 'design_dev'
  if (assigned.has('quoter')) return 'quoter'
  return null
}

export function productionNeedsCadConfirmation(value: unknown) {
  const payload = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return payload.workflowEntry !== 'labor' && productionPayloadBoolean(payload, 'needsCadConfirmation') !== false
}
