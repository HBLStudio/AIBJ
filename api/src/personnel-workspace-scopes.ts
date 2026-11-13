import type { Pool } from 'pg'
import {
  isBusinessWorkspaceId, isScopedWorkspaceRole, normalizePersonnelWorkspaceScopes,
  type PersonnelWorkspaceScopes,
} from '../../shared/workspace-scopes.js'

type Queryable = Pick<Pool, 'query'>

export function personnelWorkspaceScopesSql(userIdSql: string) {
  return `COALESCE((
    SELECT jsonb_build_object(
      'read', COALESCE(jsonb_agg(g.workspace ORDER BY g.workspace) FILTER (WHERE g.role_code = 'workspace_reader'), '[]'::jsonb),
      'edit', COALESCE(jsonb_agg(g.workspace ORDER BY g.workspace) FILTER (WHERE g.role_code = 'workspace_editor'), '[]'::jsonb)
    ) FROM personnel_workspace_scopes g WHERE g.user_id = ${userIdSql}
  ), '{"read":[],"edit":[]}'::jsonb)`
}

export async function loadPersonnelWorkspaceScopes(client: Queryable, userId: string): Promise<PersonnelWorkspaceScopes> {
  const result = await client.query<{ role_code: string; workspace: string }>(
    'SELECT role_code, workspace FROM personnel_workspace_scopes WHERE user_id = $1', [userId],
  )
  return normalizePersonnelWorkspaceScopes({
    read: result.rows.filter((row) => row.role_code === 'workspace_reader').map((row) => row.workspace),
    edit: result.rows.filter((row) => row.role_code === 'workspace_editor').map((row) => row.workspace),
  })
}

export async function loadActivePersonnelScopePairs(client: Queryable, userId: string | null) {
  if (!userId) return new Set<string>()
  const result = await client.query<{ role_code: string; workspace: string }>(
    `SELECT DISTINCT g.role_code, g.workspace FROM personnel_workspace_scopes g
       JOIN users u ON u.id = g.user_id AND u.is_active = true
      WHERE g.user_id = $1 AND EXISTS (
        SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
         WHERE ra.user_id = g.user_id AND ra.is_active = true AND r.code = g.role_code
      )`, [userId],
  )
  return new Set(result.rows
    .filter((row) => isScopedWorkspaceRole(row.role_code) && isBusinessWorkspaceId(row.workspace))
    .map((row) => `${row.role_code}:${row.workspace}`))
}

export async function replacePersonnelWorkspaceScopes(client: Queryable, userId: string, scopes: PersonnelWorkspaceScopes) {
  await client.query('DELETE FROM personnel_workspace_scopes WHERE user_id = $1', [userId])
  for (const [roleCode, workspaces] of [['workspace_reader', scopes.read], ['workspace_editor', scopes.edit]] as const) {
    for (const workspace of workspaces) {
      await client.query(
        'INSERT INTO personnel_workspace_scopes (user_id, role_code, workspace) VALUES ($1, $2, $3)',
        [userId, roleCode, workspace],
      )
    }
  }
}
