import type { Pool } from 'pg'
import { isScopedWorkspaceRole } from '../../shared/workspace-scopes.js'
import { loadActivePersonnelScopePairs } from './personnel-workspace-scopes.js'
import { currentSuperAdminSql } from './session-authorization.js'
export type PermissionSession = { userId: string | null; unionId?: string; name?: string; avatarUrl?: string | null; actingAsRole?: string | null } | null

export async function getPolicyRoles(
  pool: Pool,
  session: PermissionSession,
  workspaces: string[],
  actionKey = 'workspace.access',
  roleCodes: string[] = [],
) {
  if (!session?.userId) return new Set<string>()
  const codes = roleCodes.length ? roleCodes : null
  if (session.actingAsRole) {
    const result = await pool.query<{ role_code: string }>(
      `SELECT p.role_code, p.workspace
         FROM permission_policies p
        WHERE p.workspace = ANY($1::text[])
          AND p.role_code = $2
          AND p.action_key = $3
          AND p.effect = 'allow'
          AND p.is_published = true
          AND NOT EXISTS (
            SELECT 1 FROM permission_policies deny
             WHERE deny.workspace = p.workspace
               AND deny.role_code = p.role_code
               AND deny.action_key = p.action_key
               AND deny.field_key IS NOT DISTINCT FROM p.field_key
               AND deny.work_identity IS NOT DISTINCT FROM p.work_identity
               AND deny.record_status IS NOT DISTINCT FROM p.record_status
               AND deny.effect = 'deny'
               AND deny.is_published = true
          )
          AND ($4::text[] IS NULL OR p.role_code = ANY($4::text[]))
          AND ${currentSuperAdminSql('$5')}
        `,
      [workspaces, session.actingAsRole, actionKey, codes, session.userId],
    )
    if (!result.rows.length) return new Set<string>()
    if (!isScopedWorkspaceRole(session.actingAsRole)) return new Set([session.actingAsRole])
    const scopes = await loadActivePersonnelScopePairs(pool, session.userId)
    return result.rows.some((row) => scopes.has(`${session.actingAsRole}:${(row as { workspace?: string }).workspace}`))
      ? new Set([session.actingAsRole]) : new Set<string>()
  }
  if (!session.userId) return new Set<string>()
  const result = await pool.query<{ code: string; workspace: string }>(
    `SELECT DISTINCT r.code, p.workspace
       FROM role_assignments ra
       JOIN roles r ON r.id = ra.role_id
       JOIN permission_policies p ON p.role_code = r.code
      WHERE ra.user_id = $1 AND ra.is_active = true
        AND p.workspace = ANY($2::text[])
        AND p.action_key = $3
        AND p.effect = 'allow'
        AND p.is_published = true
        AND ($4::text[] IS NULL OR r.code = ANY($4::text[]))
        AND NOT EXISTS (
          SELECT 1 FROM permission_policies deny
           WHERE deny.workspace = p.workspace
             AND deny.role_code = p.role_code
             AND deny.action_key = p.action_key
             AND deny.field_key IS NOT DISTINCT FROM p.field_key
             AND deny.work_identity IS NOT DISTINCT FROM p.work_identity
             AND deny.record_status IS NOT DISTINCT FROM p.record_status
             AND deny.effect = 'deny'
             AND deny.is_published = true
        )`,
    [session.userId, workspaces, actionKey, codes],
  )
  const scoped = result.rows.some((row) => isScopedWorkspaceRole(row.code))
    ? await loadActivePersonnelScopePairs(pool, session.userId) : new Set<string>()
  return new Set(result.rows.filter((row) => !isScopedWorkspaceRole(row.code) || scoped.has(`${row.code}:${row.workspace}`))
    .map((row) => row.code).filter(Boolean))
}

export async function hasPolicyAction(pool: Pool, session: PermissionSession, workspace: string, actionKey: string) {
  return (await getPolicyRoles(pool, session, [workspace], actionKey)).size > 0
}

async function loadPublishedRoleActionRows(pool: Pool, workspace: string, roleCode: string, simulatedUserId?: string) {
  return pool.query<{ action_key: string; role_code?: string }>(
    `SELECT DISTINCT p.action_key, p.role_code
         FROM permission_policies p
        WHERE p.workspace = $1 AND p.role_code = $2
          AND p.effect = 'allow' AND p.is_published = true
          AND NOT EXISTS (
            SELECT 1 FROM permission_policies deny
             WHERE deny.workspace = p.workspace AND deny.role_code = p.role_code
               AND deny.action_key = p.action_key
               AND deny.field_key IS NOT DISTINCT FROM p.field_key
               AND deny.work_identity IS NOT DISTINCT FROM p.work_identity
               AND deny.record_status IS NOT DISTINCT FROM p.record_status
               AND deny.effect = 'deny' AND deny.is_published = true
          )
          ${simulatedUserId === undefined ? '' : `AND ${currentSuperAdminSql('$3')}`}`,
    simulatedUserId === undefined ? [workspace, roleCode] : [workspace, roleCode, simulatedUserId],
  )
}

/** Policy definitions only: callers must separately enforce identity and record ownership. */
export async function getPublishedRoleActionKeys(pool: Pool, workspace: string, roleCode: string) {
  const result = await loadPublishedRoleActionRows(pool, workspace, roleCode)
  return new Set(result.rows.map(row => row.action_key).filter(Boolean))
}

export async function getPolicyActionKeys(pool: Pool, session: PermissionSession, workspace: string) {
  if (!session?.userId) return new Set<string>()
  const result = session.actingAsRole
    ? await loadPublishedRoleActionRows(pool, workspace, session.actingAsRole, session.userId)
    : session.userId
      ? await pool.query<{ action_key: string; role_code?: string }>(
        `SELECT DISTINCT p.action_key, p.role_code
           FROM role_assignments ra
           JOIN roles r ON r.id = ra.role_id
           JOIN permission_policies p ON p.role_code = r.code
          WHERE ra.user_id = $1 AND ra.is_active = true
            AND p.workspace = $2 AND p.effect = 'allow' AND p.is_published = true
            AND NOT EXISTS (
              SELECT 1 FROM permission_policies deny
               WHERE deny.workspace = p.workspace AND deny.role_code = p.role_code
                 AND deny.action_key = p.action_key
                 AND deny.field_key IS NOT DISTINCT FROM p.field_key
                 AND deny.work_identity IS NOT DISTINCT FROM p.work_identity
                 AND deny.record_status IS NOT DISTINCT FROM p.record_status
                 AND deny.effect = 'deny' AND deny.is_published = true
            )`,
        [session.userId, workspace],
      )
      : { rows: [] as Array<{ action_key: string; role_code?: string }> }
  const scopes = result.rows.some((row) => isScopedWorkspaceRole(row.role_code))
    ? await loadActivePersonnelScopePairs(pool, session.userId) : new Set<string>()
  return new Set(result.rows
    .filter((row) => !isScopedWorkspaceRole(row.role_code) || scopes.has(`${row.role_code}:${workspace}`))
    .map((row) => row.action_key).filter(Boolean))
}
