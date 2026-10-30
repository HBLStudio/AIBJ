import type { ProductionCreationRole } from '../../shared/production-creation-role'
import { creationGridDisplayColumns, gridColumnId } from './productionOrderGridModel'

export const productionGridColumnOrderKey = (role: ProductionCreationRole) => `aibj.production-create.columns.${role === 'sales' ? 'v2' : 'v1'}.${role}`

export function readProductionGridColumnOrder(role: ProductionCreationRole) {
  let saved: unknown
  try { saved = JSON.parse(localStorage.getItem(productionGridColumnOrderKey(role)) ?? 'null') } catch { /* Use defaults when storage is unavailable or invalid. */ }
  return creationGridDisplayColumns(role, saved).map(gridColumnId)
}

export function saveProductionGridColumnOrder(role: ProductionCreationRole, order: readonly string[]) {
  const normalized = creationGridDisplayColumns(role, order).map(gridColumnId)
  try { localStorage.setItem(productionGridColumnOrderKey(role), JSON.stringify(normalized)); return true }
  catch { return false }
}
