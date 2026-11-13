import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { DATA_WORKSPACE_TABLE_NAMES, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { getSessionUser } from './feishu-auth.js'
import { supplierRosterSalesBlockedSql } from './supplier-roster-sales-policy.js'

export type TablePermission = { canRead: boolean; canEdit: boolean; canManage: boolean }
type Session = { unionId: string; actingAsRole?: string | null }
export const isDataTable = (category: string) => DATA_WORKSPACE_TABLE_NAMES.some((name) => name === category)

// Roles never confer table editing rights, including during role previews.
export async function getDataTablePermissions(pool: Pick<Pool, 'query'>, session: Session) {
  const result = await pool.query<{ category: string; permission: string; manager: boolean; roster_blocked: boolean }>(
    `SELECT g.category, g.permission, EXISTS (
       SELECT 1 FROM data_permission_managers m WHERE m.union_id = u.feishu_union_id
     ) AS manager, ${supplierRosterSalesBlockedSql('u.id')} AS roster_blocked
     FROM users u LEFT JOIN data_table_grants g ON g.union_id = u.feishu_union_id
     WHERE u.feishu_union_id = $1 AND u.is_active = true`, [session.unionId],
  )
  const canManage = !session.actingAsRole && result.rows.some((row) => row.manager)
  const managerCanRead = result.rows.some((row) => row.manager)
  return new Map<string, TablePermission>(DATA_WORKSPACE_TABLE_NAMES.map((category) => {
    if (category === SUPPLIER_ROSTER_TABLE && (session.actingAsRole === 'sales' || result.rows.some(row => row.roster_blocked))) {
      return [category, { canRead: false, canEdit: false, canManage: false }]
    }
    const grants = result.rows.filter((row) => row.category === category)
    const canEdit = grants.some((row) => row.permission === 'edit')
    return [category, { canRead: managerCanRead || canEdit || grants.some((row) => row.permission === 'read'), canEdit, canManage }]
  }))
}

export async function requireDataTableAccess(request: FastifyRequest, reply: FastifyReply, config: AppConfig, pool: Pool | null, category?: string, edit = false) {
  const session = await getSessionUser(request, config, pool)
  if (!session) { reply.code(401).send({ error: 'unauthenticated' }); return null }
  if (!pool) { reply.code(503).send({ error: 'database_not_configured' }); return null }
  if (category !== undefined && !isDataTable(category)) { reply.code(404).send({ error: 'reference_table_unknown' }); return null }
  const permissions = await getDataTablePermissions(pool, session)
  const permission = category === undefined ? null : permissions.get(category)!
  if (permission ? !(edit ? permission.canEdit : permission.canRead) : ![...permissions.values()].some((item) => item.canRead)) {
    reply.code(403).send({ error: edit ? 'data_table_edit_forbidden' : 'data_table_read_forbidden' })
    return null
  }
  return { session, pool, permissions, permission }
}
