import type { Pool } from 'pg'
import { getSessionUser } from './feishu-auth.js'
import { getPolicyRoles } from './permission-policies.js'

export const DATA_WORKSPACE_ROLES = ['super_admin', 'quoter'] as const

export async function getDataWorkspaceRoles(pool: Pool, session: Awaited<ReturnType<typeof getSessionUser>>) {
  return getPolicyRoles(pool, session, ['data'], 'workspace.access', [...DATA_WORKSPACE_ROLES])
}

export function hasDataWorkspaceAccess(roles: Set<string>) {
  return DATA_WORKSPACE_ROLES.some((role) => roles.has(role))
}
