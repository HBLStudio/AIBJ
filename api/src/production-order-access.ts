import { hasProductionFollowerRole } from '../../shared/production-following.js'
import type { Pool } from 'pg'
import { getPolicyRoles } from './permission-policies.js'
import { hasProductionOwnerRole } from '../../shared/production-entry.js'
import { productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { testRecordAccessibleSql } from './test-record-scope.js'

export type ProductionWorkspaceRole = 'super_admin' | 'sales' | 'order_follower' | 'design_dev' | 'quoter' | 'production_closer' | 'production_reader' | 'workspace_reader' | 'workspace_editor'

const productionRoleCodes: ProductionWorkspaceRole[] = ['super_admin', 'sales', 'order_follower', 'design_dev', 'quoter', 'production_closer', 'production_reader', 'workspace_reader', 'workspace_editor']

export async function getProductionWorkspaceRoles(
  pool: Pool,
  session: { userId: string | null; unionId?: string; actingAsRole?: string | null; grayEnabled?: boolean } | null,
): Promise<Set<ProductionWorkspaceRole>> {
  const roles = await getPolicyRoles(pool, session, ['production'], 'workspace.access', productionRoleCodes)
  return new Set([...roles].filter((role): role is ProductionWorkspaceRole =>
    productionRoleCodes.includes(role as ProductionWorkspaceRole)))
}

export function hasProductionWorkspaceAccess(roles: Iterable<string>) {
  const assigned = roles instanceof Set ? roles : new Set(roles)
  return hasProductionOwnerRole(assigned) || hasProductionFollowerRole(assigned) || assigned.has('production_closer') || assigned.has('production_reader') || assigned.has('workspace_reader') || assigned.has('workspace_editor')
}

export function canFollowProductionOrder(roles: Iterable<string>) {
  const assigned = roles instanceof Set ? roles : new Set(roles)
  return assigned.has('super_admin') || hasProductionFollowerRole(assigned)
}

export function canCreateProductionOrder(roles: Iterable<string>) {
  return hasProductionOwnerRole(roles)
}

export function canActOnProductionOrder(roles: Iterable<string>) {
  return hasProductionOwnerRole(roles) || hasProductionFollowerRole(roles) || new Set(roles).has('production_closer')
}

export function productionSeesAll(roles: Iterable<string>) {
  const assigned = roles instanceof Set ? roles : new Set(roles)
  return assigned.has('super_admin') || assigned.has('production_reader') || assigned.has('workspace_reader') || assigned.has('workspace_editor')
}

export function canWriteProductionData(roles: Iterable<string>) {
  const assigned = roles instanceof Set ? roles : new Set(roles)
  return ['super_admin', 'sales', 'order_follower', 'design_dev', 'quoter'].some((role) => assigned.has(role))
}

// Empty legacy statuses keep their existing handler-based workflow fallback.
export function productionAssignmentSubmitted(workflowStatus: string | null | undefined, salespersonUnionId?: string | null, handlerUnionId?: string | null) {
  return workflowStatus?.trim() !== '待指派跟单员' || productionSameOwnerSupplierStep(workflowStatus, salespersonUnionId, handlerUnionId)
}

export function applyProductionVisibility(
  conditions: string[],
  values: Array<string | number | string[]>,
  roles: Iterable<string>,
  unionId: string,
) {
  conditions.push(testRecordAccessibleSql('po', unionId))
  if (productionSeesAll(roles)) return
  const assigned = roles instanceof Set ? roles : new Set(roles)
  const parts: string[] = []
  const owner = hasProductionOwnerRole(assigned)
  const follower = hasProductionFollowerRole(assigned)
  if (owner || follower) {
    values.push(unionId)
    const me = `$${values.length}`
    if (owner) parts.push(`po.salesperson_union_id = ${me}`)
    if (follower) {
      parts.push(`(COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', '')) = ${me}
        AND (COALESCE(BTRIM(po.workflow_status), '') <> '待指派跟单员' OR po.salesperson_union_id = ${me}))`)
    }
  }
  if (assigned.has('production_closer')) {
    parts.push(`(COALESCE(po.close_status, '') = '待审核' OR COALESCE(po.workflow_status, '') = '已结单')`)
  }
  conditions.push(parts.length ? `(${parts.join(' OR ')})` : 'FALSE')
}
