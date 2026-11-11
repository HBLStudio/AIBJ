import type { Pool } from 'pg'
import { hasProductionOwnerRole } from '../../shared/production-entry.js'
import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { FOLLOWER_PRODUCTION_ACTIONS, SALES_PRODUCTION_ACTIONS } from '../../shared/production-actions.js'
import { productionActorOwnsBothFields } from '../../shared/production-field-editing.js'
import { getPolicyActionKeys, hasPolicyAction, type PermissionSession } from './permission-policies.js'

export type ProductionSameOwnerPolicy = { role: 'sales' | 'order_follower'; actionKeys: Set<string> } | null

// A person occupying both fields may use the other responsibility on this order.
// Resolve its published policy explicitly; never borrow global administrator rights.
export async function getProductionSameOwnerPolicy(pool: Pool, session: PermissionSession, roles: Set<string>, actionKeys: Set<string>): Promise<ProductionSameOwnerPolicy> {
  if (!session || roles.has('super_admin') || roles.has('production_reader')) return null
  const sales = hasProductionOwnerRole(roles)
  const follower = hasProductionFollowerRole(roles)
  if (sales === follower) return null
  const sourceKey = sales ? 'production.order.edit_sales' : 'production.order.edit_follower'
  if (!actionKeys.has(sourceKey)) return null
  const role = sales ? 'order_follower' : 'sales'
  const target = await getPolicyActionKeys(pool, { ...session, actingAsRole: role }, 'production')
  const denied = await pool.query<{ action_key: string }>(
    `SELECT DISTINCT deny.action_key FROM permission_policies deny
      WHERE deny.workspace = $1 AND deny.role_code = ANY($2::text[])
        AND deny.is_published = true AND deny.effect = 'deny'`,
    ['production', [...roles]],
  )
  const deniedKeys = new Set(denied.rows.map(row => row.action_key))
  const editKey = sales ? 'production.order.edit_follower' : 'production.order.edit_sales'
  if (!target.has('workspace.access') || !target.has(editKey) || deniedKeys.has(editKey)) return null
  const actions: ReadonlySet<string> = sales ? FOLLOWER_PRODUCTION_ACTIONS : SALES_PRODUCTION_ACTIONS
  return { role, actionKeys: new Set([...target].filter(key => !deniedKeys.has(key) && (key === editKey || actions.has(key.slice('production.'.length))))) }
}

export function productionRecordAccess(roles: Set<string>, actionKeys: Set<string>, unionId: string, salesperson: string | null | undefined, handler: string | null | undefined, policy: ProductionSameOwnerPolicy) {
  if (!productionActorOwnsBothFields(salesperson, handler, unionId)
    || !policy && !(hasProductionOwnerRole(roles) && hasProductionFollowerRole(roles) && actionKeys.has('production.order.edit_sales') && actionKeys.has('production.order.edit_follower'))) return { roles, actionKeys }
  const extraKeys = policy?.actionKeys ?? new Set<string>()
  return {
    roles: new Set([...roles, ...(policy ? [policy.role] : [])]),
    actionKeys: new Set([...actionKeys, ...extraKeys]),
    sameOwnerAccess: {
      editSalesFields: actionKeys.has('production.order.edit_sales') || extraKeys.has('production.order.edit_sales'),
      editFollowerFields: actionKeys.has('production.order.edit_follower') || extraKeys.has('production.order.edit_follower'),
      actions: [...new Set([...actionKeys, ...extraKeys])].filter(key => key.startsWith('production.') && !key.startsWith('production.order.')).map(key => key.slice('production.'.length)),
    },
  }
}

export function productionPolicyReader(query: Pool['query']) {
  return { query } as Pool
}

export async function getProductionFieldActionKeys(pool: Pool, session: PermissionSession, action: string) {
  const keys = ['production.order.edit_sales', 'production.order.edit_follower', `production.${action}`]
  const allowed = await Promise.all(keys.map(key => hasPolicyAction(pool, session, 'production', key)))
  return new Set(keys.filter((_, index) => allowed[index]))
}

export async function getProductionRecordFieldAccess(pool: Pool, session: PermissionSession, roles: Set<string>, salesperson: string | null | undefined, handler: string | null | undefined, actionKeys: Set<string>) {
  const policy = productionActorOwnsBothFields(salesperson, handler, session?.unionId)
    ? await getProductionSameOwnerPolicy(pool, session, roles, actionKeys) : null
  return productionRecordAccess(roles, actionKeys, session?.unionId ?? '', salesperson, handler, policy)
}
