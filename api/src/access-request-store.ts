import type { Pool } from 'pg'
import {
  ACCESS_REQUEST_CONTACT_NAMES,
  ACCESS_REQUEST_REVIEWER_NAME,
  hasWebWorkspaceRole,
} from './access-request-card.js'

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected'
export type AccessRequestGrantStatus = 'pending' | 'succeeded' | 'failed' | null

export type AccessRequestRow = {
  id: string
  applicant_union_id: string
  applicant_name: string
  role_code: string
  role_name: string
  status: AccessRequestStatus
  reviewer_union_id: string | null
  reviewer_name: string | null
  reviewed_at: Date | string | null
  grant_status: AccessRequestGrantStatus
  feishu_message_id: string | null
  created_at: Date | string
  updated_at: Date | string
}

export type AccessRequestContact = { name: string; unionId: string | null }
export type AccessRequestReviewer = { unionId: string; name: string }

type Queryable = { query: Pool['query'] }

const ACCESS_REQUEST_COLUMNS = `id, applicant_union_id, applicant_name, role_code, role_name, status,
  reviewer_union_id, reviewer_name, reviewed_at, grant_status, feishu_message_id, created_at, updated_at`

export function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code: unknown }).code === '23505')
}

export async function loadAccessRequest(client: Queryable, requestId: string) {
  const result = await client.query<AccessRequestRow>(
    `SELECT ${ACCESS_REQUEST_COLUMNS} FROM access_requests WHERE id = $1`,
    [requestId],
  )
  return result.rows[0] ?? null
}

export async function loadLatestAccessRequest(client: Queryable, applicantUnionId: string) {
  const result = await client.query<AccessRequestRow>(
    `SELECT ${ACCESS_REQUEST_COLUMNS}
       FROM access_requests
      WHERE applicant_union_id = $1
      ORDER BY created_at DESC
      LIMIT 1`,
    [applicantUnionId],
  )
  return result.rows[0] ?? null
}

export async function loadApplicantRoleCodes(client: Queryable, unionId: string) {
  const result = await client.query<{ code: string }>(
    `SELECT r.code
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id
      WHERE u.feishu_union_id = $1`,
    [unionId],
  )
  return result.rows.map((row) => row.code)
}

export async function applicantHasWebWorkspace(client: Queryable, unionId: string) {
  return hasWebWorkspaceRole(await loadApplicantRoleCodes(client, unionId))
}

export async function loadContacts(client: Queryable): Promise<AccessRequestContact[]> {
  const result = await client.query<{ name: string; union_id: string | null }>(
    `SELECT DISTINCT ON (u.name) u.name, u.feishu_union_id AS union_id
       FROM users u
       LEFT JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       LEFT JOIN roles r ON r.id = ra.role_id
      WHERE u.is_active = true AND u.name = ANY($1)
      ORDER BY u.name, CASE WHEN r.code = 'super_admin' THEN 0 ELSE 1 END, u.feishu_union_id`,
    [ACCESS_REQUEST_CONTACT_NAMES],
  )
  const byName = new Map(result.rows.map((row) => [row.name, row.union_id]))
  return ACCESS_REQUEST_CONTACT_NAMES.map((name) => ({ name, unionId: byName.get(name) ?? null }))
}

export async function loadReviewer(client: Queryable): Promise<AccessRequestReviewer | null> {
  const result = await client.query<{ union_id: string; name: string }>(
    `SELECT u.feishu_union_id AS union_id, u.name
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id
      WHERE u.is_active = true
        AND (u.name = $1 OR r.code = 'super_admin')
      ORDER BY CASE WHEN u.name = $1 THEN 0 ELSE 1 END,
               CASE WHEN r.code = 'super_admin' THEN 0 ELSE 1 END,
               u.feishu_union_id
      LIMIT 1`,
    [ACCESS_REQUEST_REVIEWER_NAME],
  )
  const row = result.rows[0]
  return row ? { unionId: row.union_id, name: row.name } : null
}

export async function loadOperator(client: Queryable, unionId: string) {
  const result = await client.query<{ name: string; is_super_admin: boolean }>(
    `SELECT u.name,
            EXISTS (
              SELECT 1
                FROM role_assignments ra
                JOIN roles r ON r.id = ra.role_id AND r.code = 'super_admin'
               WHERE ra.user_id = u.id AND ra.is_active = true
            ) AS is_super_admin
       FROM users u
      WHERE u.feishu_union_id = $1 AND u.is_active = true`,
    [unionId],
  )
  return result.rows[0] ?? null
}

export async function operatorMayReview(client: Queryable, operatorUnionId: string) {
  const [operator, reviewer] = await Promise.all([loadOperator(client, operatorUnionId), loadReviewer(client)])
  if (reviewer?.unionId === operatorUnionId) return { allowed: true, operatorName: operator?.name ?? reviewer.name }
  if (operator?.is_super_admin) return { allowed: true, operatorName: operator.name }
  return { allowed: false, operatorName: operator?.name ?? null }
}

export async function assignLocalRole(client: Queryable, unionId: string, roleCode: string) {
  const existing = await client.query<{ id: string }>(
    `SELECT ra.id
       FROM role_assignments ra
       JOIN users u ON u.id = ra.user_id
       JOIN roles r ON r.id = ra.role_id
      WHERE u.feishu_union_id = $1 AND r.code = $2
      LIMIT 1`,
    [unionId, roleCode],
  )
  if (existing.rows[0]) {
    await client.query(
      `UPDATE role_assignments SET is_active = true WHERE id = $1 AND is_active IS DISTINCT FROM true`,
      [existing.rows[0].id],
    )
    return
  }
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO role_assignments (user_id, role_id, is_active)
     SELECT u.id, r.id, true
       FROM users u
       JOIN roles r ON r.code = $2
      WHERE u.feishu_union_id = $1
     RETURNING id`,
    [unionId, roleCode],
  )
  if (!inserted.rows[0]) throw new Error('access_request_user_or_role_missing')
}

export async function grantRequestedRole(pool: Pool, request: AccessRequestRow) {
  await assignLocalRole(pool, request.applicant_union_id, request.role_code)
}
