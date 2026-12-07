import { contractWorkspaceStatusSql } from './contract-void-status.js'

export const contractUnassignedPurchaserSql = "NULLIF(BTRIM(pq.purchaser_union_id), '') IS NULL"

export const contractChangedSql = `((${contractWorkspaceStatusSql}) IN ('已变更', '已变更已下发'))`

export const contractClosedSql = `COALESCE(production_order.production_order_workflow_status, '') = '已结单'`
