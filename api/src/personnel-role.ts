import type { Pool } from 'pg'
import { parsePersonnelRoleCodes, type PersonnelRoleCode } from '../../shared/roles.js'
import { isScopedWorkspaceRole, parsePersonnelWorkspaceScopes, workspaceScopesForRoles, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes.js'
import { loadPersonnelWorkspaceScopes, replacePersonnelWorkspaceScopes } from './personnel-workspace-scopes.js'

export class PersonnelRoleError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'PersonnelRoleError'
  }
}

type Queryable = { query: Pool['query'] }

type AssignedRole = { code: string; name: string }

export type AssignablePerson = { unionId: string; name: string; avatarUrl: string | null }

export function uniquePeopleByUnionId(rows: Array<{ union_id: string; name: string; avatar_url?: string | null }>): AssignablePerson[] {
  const seen = new Map<string, AssignablePerson>()
  for (const row of rows) {
    if (!row.union_id || seen.has(row.union_id)) continue
    seen.set(row.union_id, { unionId: row.union_id, name: row.name, avatarUrl: row.avatar_url ?? null })
  }
  return [...seen.values()]
}

export async function listAssignableDefaultQuoters(client: Queryable) {
  const result = await client.query<{ union_id: string; name: string; avatar_url: string | null }>(
    `SELECT u.feishu_union_id AS union_id, u.name, u.avatar_url
       FROM users u
      WHERE u.is_active = true
        AND EXISTS (
          SELECT 1 FROM role_assignments ra
          JOIN roles r ON r.id = ra.role_id
          WHERE ra.user_id = u.id AND ra.is_active = true AND r.code IN ('quoter', 'super_admin')
        )
      ORDER BY u.name, u.feishu_union_id`,
  )
  return uniquePeopleByUnionId(result.rows)
}

type UserRow = {
  id: string
  name: string
  is_active: boolean
  default_quoter_union_id: string | null
  gray_enabled: boolean
}

async function loadUserByUnionId(client: Queryable, unionId: string, lock = false) {
  const result = await client.query<UserRow>(
    `SELECT id, name, is_active, default_quoter_union_id, gray_enabled FROM users WHERE feishu_union_id = $1${lock ? ' FOR UPDATE' : ''}`,
    [unionId],
  )
  return result.rows[0] ?? null
}

async function loadAssignableDefaultQuoter(client: Queryable, unionId: string) {
  const result = await client.query<{ union_id: string; name: string; avatar_url: string | null }>(
    `SELECT u.feishu_union_id AS union_id, u.name, u.avatar_url
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code IN ('quoter', 'super_admin')
      WHERE u.feishu_union_id = $1 AND u.is_active = true
      LIMIT 1`,
    [unionId],
  )
  const row = result.rows[0]
  return row ? { unionId: row.union_id, name: row.name, avatarUrl: row.avatar_url ?? null } : null
}

async function loadAssignedRoles(client: Queryable, userId: string, includeInactive = false) {
  const result = await client.query<AssignedRole>(
    `SELECT r.code, r.name
       FROM role_assignments ra
       JOIN roles r ON r.id = ra.role_id
      WHERE ra.user_id = $1${includeInactive ? '' : ' AND ra.is_active = true'}
      ORDER BY r.code`,
    [userId],
  )
  return result.rows
}

async function countActiveSuperAdmins(client: Queryable) {
  const result = await client.query<{ total: string }>(
    `SELECT count(*)::text AS total
       FROM role_assignments ra
       JOIN roles r ON r.id = ra.role_id
       JOIN users u ON u.id = ra.user_id
      WHERE r.code = 'super_admin' AND ra.is_active = true AND u.is_active = true`,
  )
  return Number(result.rows[0]?.total ?? 0)
}

async function replaceLocalRoles(client: Queryable, user: UserRow, roleCodes: PersonnelRoleCode[]) {
  await client.query('DELETE FROM role_assignments WHERE user_id = $1', [user.id])
  if (!roleCodes.length) return [] as AssignedRole[]
  const found = await client.query<{ id: string; code: string; name: string }>(
    `SELECT id, code, name FROM roles WHERE code = ANY($1::text[])`,
    [roleCodes],
  )
  if (found.rows.length !== roleCodes.length) throw new PersonnelRoleError('admin_role_invalid')
  const assigned: AssignedRole[] = []
  for (const code of roleCodes) {
    const next = found.rows.find((row) => row.code === code)
    if (!next) throw new PersonnelRoleError('admin_role_invalid')
    await client.query(
      `INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $2, $3)`,
      [user.id, next.id, user.is_active],
    )
    assigned.push({ code: next.code, name: next.name })
  }
  return assigned
}

function sameRoles(roles: AssignedRole[], roleCodes: PersonnelRoleCode[]) {
  if (roles.length !== roleCodes.length) return false
  const current = [...roles.map((role) => role.code)].sort()
  const next = [...roleCodes].sort()
  return current.every((code, index) => code === next[index])
}

export async function assignPersonnelRole(
  pool: Pool,
  input: { unionId: string; roleCodes: string[]; actorUserId: string; workspaceScopes?: PersonnelWorkspaceScopes },
) {
  const nextCodes = parsePersonnelRoleCodes(input.roleCodes)
  if (!nextCodes) throw new PersonnelRoleError('admin_role_invalid')
  const suppliedScopes = input.workspaceScopes === undefined ? undefined : parsePersonnelWorkspaceScopes(input.workspaceScopes)
  if (suppliedScopes === null) throw new PersonnelRoleError('admin_workspace_scopes_invalid')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const user = await loadUserByUnionId(client, input.unionId, true)
    if (!user) throw new PersonnelRoleError('admin_user_not_found')
    const currentRoles = await loadAssignedRoles(client, user.id, !user.is_active)
    const scoped = suppliedScopes !== undefined || nextCodes.some(isScopedWorkspaceRole) || currentRoles.some((role) => isScopedWorkspaceRole(role.code))
    const previousScopes = scoped ? await loadPersonnelWorkspaceScopes(client, user.id) : { read: [], edit: [] }
    const workspaceScopes = workspaceScopesForRoles(suppliedScopes ?? previousScopes, nextCodes)
    const scopesChanged = JSON.stringify(previousScopes) !== JSON.stringify(workspaceScopes)
    if (sameRoles(currentRoles, nextCodes) && !scopesChanged) {
      await client.query('COMMIT')
      return { unionId: input.unionId, name: user.name, isActive: user.is_active, roles: currentRoles, workspaceScopes }
    }
    const removingSuperAdmin = currentRoles.some((item) => item.code === 'super_admin') && !nextCodes.includes('super_admin')
    if (removingSuperAdmin && user.is_active && await countActiveSuperAdmins(client) <= 1) {
      throw new PersonnelRoleError('last_super_admin')
    }
    const roles = sameRoles(currentRoles, nextCodes) ? currentRoles : await replaceLocalRoles(client, user, nextCodes)
    if (!nextCodes.includes('super_admin')) {
      await client.query('UPDATE auth_sessions SET acting_as_role = NULL WHERE union_id = $1 AND acting_as_role IS NOT NULL', [input.unionId])
    }
    if (scoped) await replacePersonnelWorkspaceScopes(client, user.id, workspaceScopes)
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, before_value, after_value, source, created_at)
       VALUES ($1, 'admin.user.role', 'user', $2, $3::jsonb, $4::jsonb, 'web', clock_timestamp())`,
      [input.actorUserId, user.id, JSON.stringify({ roles: currentRoles, workspaceScopes: previousScopes }), JSON.stringify({ roles, workspaceScopes })],
    )
    await client.query('COMMIT')
    return { unionId: input.unionId, name: user.name, isActive: user.is_active, roles, workspaceScopes }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof PersonnelRoleError) throw error
    throw new PersonnelRoleError('admin_role_save_failed')
  } finally {
    client.release()
  }
}

export async function setPersonnelEmployment(
  pool: Pool,
  input: { unionId: string; isActive: boolean; actorUserId: string | null; source?: string },
) {
  const user = await loadUserByUnionId(pool, input.unionId)
  if (!user) throw new PersonnelRoleError('admin_user_not_found')
  const currentRoles = await loadAssignedRoles(pool, user.id)
  if (user.is_active === input.isActive) {
    return { unionId: input.unionId, name: user.name, isActive: user.is_active, roles: currentRoles }
  }

  const leavingSuperAdmin = !input.isActive && currentRoles.some((item) => item.code === 'super_admin')
  if (leavingSuperAdmin && await countActiveSuperAdmins(pool) <= 1) {
    throw new PersonnelRoleError('last_super_admin')
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('UPDATE users SET is_active = $1, updated_at = now() WHERE id = $2', [input.isActive, user.id])
    await client.query('UPDATE role_assignments SET is_active = $1 WHERE user_id = $2', [input.isActive, user.id])
    if (!input.isActive) await client.query('DELETE FROM auth_sessions WHERE union_id = $1', [input.unionId])
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, before_value, after_value, source, created_at)
       VALUES ($1::uuid, 'admin.user.employment', 'user', $2, $3::jsonb, $4::jsonb, $5, clock_timestamp())`,
      [input.actorUserId, user.id, JSON.stringify({ isActive: user.is_active }), JSON.stringify({ isActive: input.isActive }), input.source ?? 'web'],
    )
    await client.query('COMMIT')
    return { unionId: input.unionId, name: user.name, isActive: input.isActive, roles: currentRoles }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof PersonnelRoleError) throw error
    throw new PersonnelRoleError('admin_employment_save_failed')
  } finally {
    client.release()
  }
}

export async function setPersonnelDefaultQuoter(
  pool: Pool,
  input: { unionId: string; defaultQuoterUnionId: string | null; actorUserId: string },
) {
  const user = await loadUserByUnionId(pool, input.unionId)
  if (!user) throw new PersonnelRoleError('admin_user_not_found')
  const nextId = input.defaultQuoterUnionId?.trim() || null
  const nextQuoter = nextId ? await loadAssignableDefaultQuoter(pool, nextId) : null
  if (nextId && !nextQuoter) throw new PersonnelRoleError('admin_default_quoter_invalid')

  const currentId = user.default_quoter_union_id ?? null
  const currentRoles = await loadAssignedRoles(pool, user.id)
  if (currentId === nextId) {
    return {
      unionId: input.unionId,
      name: user.name,
      isActive: user.is_active,
      roles: currentRoles,
      defaultQuoter: nextQuoter,
    }
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      'UPDATE users SET default_quoter_union_id = $1, updated_at = now() WHERE id = $2',
      [nextId, user.id],
    )
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, 'admin.user.default_quoter', 'user', $2, $3::jsonb, $4::jsonb, 'web')`,
      [input.actorUserId, user.id, JSON.stringify({ defaultQuoterUnionId: currentId }), JSON.stringify({ defaultQuoterUnionId: nextId })],
    )
    await client.query('COMMIT')
    return {
      unionId: input.unionId,
      name: user.name,
      isActive: user.is_active,
      roles: currentRoles,
      defaultQuoter: nextQuoter,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof PersonnelRoleError) throw error
    throw new PersonnelRoleError('admin_default_quoter_save_failed')
  } finally {
    client.release()
  }
}

export async function setPersonnelGrayEnabled(
  pool: Pool,
  input: { unionId: string; enabled: boolean; actorUserId: string },
) {
  const user = await loadUserByUnionId(pool, input.unionId)
  if (!user) throw new PersonnelRoleError('admin_user_not_found')
  if (user.gray_enabled === input.enabled) {
    return { unionId: input.unionId, name: user.name, isActive: user.is_active, grayEnabled: user.gray_enabled }
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('UPDATE users SET gray_enabled = $1, updated_at = now() WHERE id = $2', [input.enabled, user.id])
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, 'admin.user.gray_enabled', 'user', $2, $3::jsonb, $4::jsonb, 'web')`,
      [input.actorUserId, user.id, JSON.stringify({ grayEnabled: user.gray_enabled }), JSON.stringify({ grayEnabled: input.enabled })],
    )
    await client.query('COMMIT')
    return { unionId: input.unionId, name: user.name, isActive: user.is_active, grayEnabled: input.enabled }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof PersonnelRoleError) throw error
    throw new PersonnelRoleError('admin_gray_enabled_save_failed')
  } finally {
    client.release()
  }
}
