import { hasProductionFollowerRole } from '../../shared/production-following'
import { productionActorOwnsBothFields } from '../../shared/production-field-editing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'

export function productionRecordAccess(record: ProductionListRecord, access: ProductionTableAccess) {
  const sameOwner = productionActorOwnsBothFields(record.salesperson?.unionId, record.handler?.unionId, access.unionId)
  if (!access.roleCodes.some((role) => ['sales', 'order_follower', 'design_dev', 'quoter', 'super_admin'].includes(role))) return { sameOwner, sales: false, follower: false, actions: [] }
  const capability = sameOwner ? record.sameOwnerAccess : undefined
  const admin = access.roleCodes.includes('super_admin')
  return {
    sameOwner,
    sales: capability ? capability.editSalesFields : Boolean(access.permissions?.editSalesFields && (admin || access.unionId && record.salesperson?.unionId === access.unionId && access.roleCodes.some((role) => ['sales', 'design_dev', 'quoter'].includes(role)))),
    follower: capability ? capability.editFollowerFields : Boolean(access.permissions?.editFollowerFields && (admin || access.unionId && record.handler?.unionId === access.unionId && hasProductionFollowerRole(access.roleCodes))),
    actions: capability?.actions ?? access.permissions?.actions ?? [],
  }
}
