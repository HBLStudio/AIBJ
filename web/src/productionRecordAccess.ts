import { hasProductionFollowerRole } from '../../shared/production-following'
import { productionActorOwnsBothFields } from '../../shared/production-field-editing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'

export function productionRecordAccess(record: ProductionListRecord, access: ProductionTableAccess) {
  const sameOwner = productionActorOwnsBothFields(record.salesperson?.unionId, record.handler?.unionId, access.unionId)
  const workspaceEditor = access.roleCodes.includes('workspace_editor')
  const ordinaryRole = access.roleCodes.some((role) => ['sales', 'order_follower', 'design_dev', 'quoter', 'super_admin'].includes(role))
  const capability = ordinaryRole && sameOwner ? record.sameOwnerAccess : undefined
  const admin = access.roleCodes.includes('super_admin')
  const sales = ordinaryRole && (capability ? capability.editSalesFields : Boolean(access.permissions?.editSalesFields && (admin || access.unionId && record.salesperson?.unionId === access.unionId && access.roleCodes.some((role) => ['sales', 'design_dev', 'quoter'].includes(role)))))
  const follower = ordinaryRole && (capability ? capability.editFollowerFields : Boolean(access.permissions?.editFollowerFields && (admin || access.unionId && record.handler?.unionId === access.unionId && hasProductionFollowerRole(access.roleCodes))))
  return {
    sameOwner,
    workspaceEditor,
    sales: sales || Boolean(workspaceEditor && access.permissions?.editSalesFields),
    follower: follower || Boolean(workspaceEditor && access.permissions?.editFollowerFields),
    actions: ordinaryRole ? capability?.actions ?? access.permissions?.actions ?? [] : [],
  }
}
