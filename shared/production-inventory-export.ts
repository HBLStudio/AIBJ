export const MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS = 5000
export const PRODUCTION_INVENTORY_SKU_STATUS = '等待开发'
export const PRODUCTION_INVENTORY_WAREHOUSE = '默认仓库'

export function canExportProductionInventory(roles: Iterable<string>) {
  const assigned = new Set(roles)
  // Match the production list's existing supplier visibility boundary.
  return assigned.has('super_admin') || assigned.has('workspace_reader') || assigned.has('workspace_editor') || (assigned.has('design_dev') && !assigned.has('sales')) || (assigned.has('order_follower') && !assigned.has('sales'))
}
