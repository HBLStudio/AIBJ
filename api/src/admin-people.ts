import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { isPersonnelRoleCode, type PersonnelRoleCode } from '../../shared/roles.js'
import { isScopedWorkspaceRole, normalizePersonnelWorkspaceScopes, workspaceScopeAllowsRole, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes.js'
import { personnelWorkspaceScopesSql } from './personnel-workspace-scopes.js'
import { DATA_WORKSPACE_TABLE_NAMES, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { supplierRosterSalesBlockedSql } from './supplier-roster-sales-policy.js'
import { applyAccessRequestDecision } from './access-requests.js'
import { requestableRoleName } from './access-request-card.js'
import { loadAccessRequest, type AccessRequestRow } from './access-request-store.js'
import { escapeLike, JOB_ID_RE, parseLimit, parsePage, requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { assignPersonnelRole, listAssignableDefaultQuoters, PersonnelRoleError, setPersonnelDefaultQuoter, setPersonnelEmployment, setPersonnelGrayEnabled } from './personnel-role.js'

type AdminUserRow = {
  union_id: string
  name: string
  avatar_url: string | null
  is_active: boolean
  default_quoter_union_id: string | null
  default_quoter_name: string | null
  default_quoter_avatar_url: string | null
  role_code: string | null
  role_name: string | null
  workspace: string | null
  action_key: string | null
  field_key: string | null
  effect: 'allow' | 'deny' | null
  gray_enabled: boolean
  data_can_read: boolean
  workspace_scopes?: unknown
  assignment_active?: boolean
}

const reviewBodySchema = z.object({
  decision: z.enum(['approve', 'reject']),
})

const UNION_ID_RE = /^[A-Za-z0-9_.:-]{4,128}$/

const roleBodySchema = z.object({
  roleCodes: z.array(z.string().max(80)).max(20),
  workspaceScopes: z.object({
    read: z.array(z.enum(['quotation', 'production', 'labor', 'contract'])).max(8),
    edit: z.array(z.enum(['quotation', 'production', 'labor', 'contract'])).max(8),
  }).strict().optional(),
})

const employmentBodySchema = z.object({
  isActive: z.boolean(),
})

const defaultQuoterBodySchema = z.object({
  defaultQuoterUnionId: z.string().max(128).nullable(),
})
const grayEnabledBodySchema = z.object({ enabled: z.boolean() })

const NAME_QUERY_MAX = 80
const PEOPLE_PAGE_SIZE = 20

function personnelRoleHttpError(error: unknown) {
  if (error instanceof PersonnelRoleError) {
    if (error.code === 'admin_user_not_found') return { status: 404 as const, error: error.code }
    if (error.code === 'admin_role_invalid' || error.code === 'admin_default_quoter_invalid' || error.code === 'admin_workspace_scopes_invalid') return { status: 400 as const, error: error.code }
    if (error.code === 'last_super_admin') return { status: 409 as const, error: error.code }
    if (error.code === 'admin_role_save_failed' || error.code === 'admin_employment_save_failed' || error.code === 'admin_default_quoter_save_failed' || error.code === 'admin_gray_enabled_save_failed') {
      return { status: 503 as const, error: error.code }
    }
  }
  return { status: 503 as const, error: 'admin_role_save_failed' }
}

function employmentStatusFilter(value: unknown) {
  if (value === 'active') return true
  if (value === 'inactive') return false
  return null
}

function nameQueryFilter(value: unknown) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().slice(0, NAME_QUERY_MAX)
  return trimmed ? `%${escapeLike(trimmed)}%` : null
}

function roleQueryFilter(value: unknown): PersonnelRoleCode | null | 'invalid' {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return isPersonnelRoleCode(trimmed) ? trimmed : 'invalid'
}

function publicAccessRequest(row: AccessRequestRow) {
  return {
    id: row.id,
    applicantUnionId: row.applicant_union_id,
    applicantName: row.applicant_name,
    roleCode: row.role_code,
    roleName: requestableRoleName(row.role_code) ?? row.role_name,
    status: row.status,
    grantStatus: row.grant_status,
    reviewerUnionId: row.reviewer_union_id,
    reviewerName: row.reviewer_name,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
  }
}

export async function registerAdminPeopleRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: { q?: string; status?: string; role?: string; limit?: string; page?: string } }>('/api/admin/users', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    const nameLike = nameQueryFilter(request.query.q)
    const isActive = employmentStatusFilter(request.query.status)
    const roleCode = roleQueryFilter(request.query.role)
    if (roleCode === 'invalid') return reply.code(400).send({ error: 'admin_role_invalid', requestId: request.id })
    const paging = request.query.page !== undefined || request.query.limit !== undefined
    const requestedPage = parsePage(request.query.page)
    try {
      const count = await pool!.query<{ total: string }>(
        `SELECT count(*)::text AS total
         FROM users u
         WHERE ($1::text IS NULL OR u.name ILIKE $1 ESCAPE '\\')
           AND ($2::boolean IS NULL OR u.is_active = $2)
           AND ($3::text IS NULL OR EXISTS (
             SELECT 1 FROM role_assignments ra
             JOIN roles r ON r.id = ra.role_id
             WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = $3
           ))`,
        [nameLike, isActive, roleCode],
      )
      const total = Number(count.rows[0]?.total ?? 0)
      const pageSize = paging ? parseLimit(request.query.limit, PEOPLE_PAGE_SIZE) : Math.max(total, 1)
      const page = paging ? Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize) || 1)) : 1
      const rows = await pool!.query<AdminUserRow>(
        `SELECT u.feishu_union_id AS union_id, u.name, u.avatar_url, u.is_active,
                u.default_quoter_union_id, dq.name AS default_quoter_name, dq.avatar_url AS default_quoter_avatar_url,
                u.gray_enabled, ra.is_active AS assignment_active,
                ${personnelWorkspaceScopesSql('u.id')} AS workspace_scopes,
                u.is_active AND (
                  EXISTS (SELECT 1 FROM data_permission_managers m WHERE m.union_id = u.feishu_union_id)
                  OR EXISTS (SELECT 1 FROM data_table_grants g
                    WHERE g.union_id = u.feishu_union_id AND g.category = ANY($6::text[])
                      AND (g.category <> '${SUPPLIER_ROSTER_TABLE}' OR NOT ${supplierRosterSalesBlockedSql('u.id')}))
                ) AS data_can_read,
                r.code AS role_code, r.name AS role_name,
                p.workspace, p.action_key, p.field_key, p.effect
         FROM (
           SELECT id, feishu_union_id, name, avatar_url, is_active, default_quoter_union_id, gray_enabled
           FROM users
           WHERE ($1::text IS NULL OR name ILIKE $1 ESCAPE '\\')
             AND ($2::boolean IS NULL OR is_active = $2)
             AND ($3::text IS NULL OR EXISTS (
               SELECT 1 FROM role_assignments ra
               JOIN roles r ON r.id = ra.role_id
               WHERE ra.user_id = users.id AND ra.is_active = true AND r.code = $3
             ))
           ORDER BY name, feishu_union_id
           LIMIT $4 OFFSET $5
         ) u
         LEFT JOIN users dq ON dq.feishu_union_id = u.default_quoter_union_id
         LEFT JOIN role_assignments ra ON ra.user_id = u.id AND (ra.is_active = true OR u.is_active = false)
         LEFT JOIN roles r ON r.id = ra.role_id
         LEFT JOIN permission_policies p ON p.role_code = r.code AND p.is_published = true
         ORDER BY u.name, u.feishu_union_id, r.code, p.workspace, p.action_key, p.field_key`,
        [nameLike, isActive, roleCode, paging ? pageSize : null, paging ? (page - 1) * pageSize : 0, DATA_WORKSPACE_TABLE_NAMES],
      )
      const defaultQuoterOptions = await listAssignableDefaultQuoters(pool!)
      const users = new Map<string, {
        unionId: string
        name: string
        avatarUrl: string | null
        isActive: boolean
        defaultQuoter: { unionId: string; name: string; avatarUrl: string | null } | null
        grayEnabled: boolean
        workspaceScopes: PersonnelWorkspaceScopes
        roles: Array<{ code: string; name: string }>
        permissions: Array<{ workspace: string; actionKey: string | null; fieldKey: string | null; effect: 'allow' | 'deny' }>
      }>()
      for (const row of rows.rows) {
        const user = users.get(row.union_id) ?? {
          unionId: row.union_id,
          name: row.name,
          avatarUrl: row.avatar_url,
          isActive: row.is_active,
          defaultQuoter: row.default_quoter_union_id
            ? { unionId: row.default_quoter_union_id, name: row.default_quoter_name || '未知报价员', avatarUrl: row.default_quoter_avatar_url ?? null }
            : null,
          grayEnabled: row.gray_enabled,
          workspaceScopes: normalizePersonnelWorkspaceScopes(row.workspace_scopes),
          roles: [],
          permissions: [],
        }
        if (row.role_code && row.role_name && !user.roles.some((role) => role.code === row.role_code)) {
          user.roles.push({ code: row.role_code, name: row.role_name })
        }
        const roleScopeAllowed = !isScopedWorkspaceRole(row.role_code) || workspaceScopeAllowsRole(user.workspaceScopes, row.role_code, row.workspace)
        if (row.workspace && row.effect && user.isActive && row.assignment_active !== false && roleScopeAllowed && !(row.workspace === 'data' && row.action_key === 'workspace.access') && !user.permissions.some((item) => item.workspace === row.workspace && item.actionKey === row.action_key && item.fieldKey === row.field_key && item.effect === row.effect)) {
          user.permissions.push({ workspace: row.workspace, actionKey: row.action_key, fieldKey: row.field_key, effect: row.effect })
        }
        if (row.data_can_read && !user.permissions.some((item) => item.workspace === 'data' && item.actionKey === 'workspace.access')) {
          user.permissions.push({ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' })
        }
        users.set(row.union_id, user)
      }
      return {
        total,
        page,
        pageSize: paging ? pageSize : total,
        users: [...users.values()],
        defaultQuoterOptions,
      }
    } catch (error) {
      request.log.error({ err: error }, 'Admin user list query failed')
      return reply.code(503).send({ error: 'admin_users_failed', requestId: request.id })
    }
  })

  app.put<{ Params: { unionId: string } }>('/api/admin/users/:unionId/role', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200 || !access.session) return sendAdminAccessError(request, reply, access.status)
    if (!access.session.userId) return reply.code(503).send({ error: 'admin_role_save_failed', requestId: request.id })
    if (!UNION_ID_RE.test(request.params.unionId)) return reply.code(400).send({ error: 'union_id_invalid', requestId: request.id })
    const parsed = roleBodySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'admin_role_invalid', requestId: request.id })
    try {
      const user = await assignPersonnelRole(pool!, {
        unionId: request.params.unionId,
        roleCodes: parsed.data.roleCodes,
        workspaceScopes: parsed.data.workspaceScopes,
        actorUserId: access.session.userId,
      })
      return { user }
    } catch (error) {
      const mapped = personnelRoleHttpError(error)
      if (mapped.status === 503) request.log.error({ err: error, unionId: request.params.unionId }, 'Admin personnel role save failed')
      return reply.code(mapped.status).send({ error: mapped.error, requestId: request.id })
    }
  })

  app.put<{ Params: { unionId: string } }>('/api/admin/users/:unionId/employment', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200 || !access.session) return sendAdminAccessError(request, reply, access.status)
    if (!access.session.userId) return reply.code(503).send({ error: 'admin_employment_save_failed', requestId: request.id })
    if (!UNION_ID_RE.test(request.params.unionId)) return reply.code(400).send({ error: 'union_id_invalid', requestId: request.id })
    const parsed = employmentBodySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'admin_employment_invalid', requestId: request.id })
    try {
      const user = await setPersonnelEmployment(pool!, {
        unionId: request.params.unionId,
        isActive: parsed.data.isActive,
        actorUserId: access.session.userId,
      })
      return { user }
    } catch (error) {
      const mapped = personnelRoleHttpError(error)
      const statusError = mapped.error === 'admin_role_save_failed' ? 'admin_employment_save_failed' : mapped.error
      if (mapped.status === 503) request.log.error({ err: error, unionId: request.params.unionId }, 'Admin personnel employment save failed')
      return reply.code(mapped.status).send({ error: statusError, requestId: request.id })
    }
  })

  app.put<{ Params: { unionId: string } }>('/api/admin/users/:unionId/default-quoter', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200 || !access.session) return sendAdminAccessError(request, reply, access.status)
    if (!access.session.userId) return reply.code(503).send({ error: 'admin_default_quoter_save_failed', requestId: request.id })
    if (!UNION_ID_RE.test(request.params.unionId)) return reply.code(400).send({ error: 'union_id_invalid', requestId: request.id })
    const parsed = defaultQuoterBodySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'admin_default_quoter_invalid', requestId: request.id })
    const defaultQuoterUnionId = parsed.data.defaultQuoterUnionId?.trim() || null
    if (defaultQuoterUnionId && !UNION_ID_RE.test(defaultQuoterUnionId)) return reply.code(400).send({ error: 'admin_default_quoter_invalid', requestId: request.id })
    try {
      const user = await setPersonnelDefaultQuoter(pool!, {
        unionId: request.params.unionId,
        defaultQuoterUnionId,
        actorUserId: access.session.userId,
      })
      return { user }
    } catch (error) {
      const mapped = personnelRoleHttpError(error)
      const statusError = mapped.error === 'admin_role_save_failed' ? 'admin_default_quoter_save_failed' : mapped.error
      if (mapped.status === 503) request.log.error({ err: error, unionId: request.params.unionId }, 'Admin personnel default quoter save failed')
      return reply.code(mapped.status).send({ error: statusError, requestId: request.id })
    }
  })

  app.put<{ Params: { unionId: string } }>('/api/admin/users/:unionId/gray-enabled', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200 || !access.session) return sendAdminAccessError(request, reply, access.status)
    if (!access.session.userId) return reply.code(503).send({ error: 'admin_gray_enabled_save_failed', requestId: request.id })
    if (!UNION_ID_RE.test(request.params.unionId)) return reply.code(400).send({ error: 'union_id_invalid', requestId: request.id })
    const parsed = grayEnabledBodySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'admin_gray_enabled_invalid', requestId: request.id })
    try {
      const user = await setPersonnelGrayEnabled(pool!, { unionId: request.params.unionId, enabled: parsed.data.enabled, actorUserId: access.session.userId })
      return { user }
    } catch (error) {
      const mapped = personnelRoleHttpError(error)
      if (mapped.status === 503) request.log.error({ err: error, unionId: request.params.unionId }, 'Admin gray-enabled save failed')
      return reply.code(mapped.status).send({ error: mapped.error, requestId: request.id })
    }
  })

  app.get<{ Querystring: { limit?: string; page?: string; status?: string } }>('/api/admin/access-requests', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    const status = request.query.status === 'pending' || request.query.status === 'approved' || request.query.status === 'rejected'
      ? request.query.status
      : null
    try {
      const pageSize = parseLimit(request.query.limit, 50)
      const requestedPage = parsePage(request.query.page)
      const count = await pool!.query<{ total: string }>(
        `SELECT count(*)::text AS total FROM access_requests WHERE ($1::text IS NULL OR status = $1)`,
        [status],
      )
      const total = Number(count.rows[0]?.total ?? 0)
      const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize) || 1))
      const result = await pool!.query<AccessRequestRow>(
        `SELECT id, applicant_union_id, applicant_name, role_code, role_name, status,
                reviewer_union_id, reviewer_name, reviewed_at, grant_status, feishu_message_id, created_at, updated_at
         FROM access_requests
         WHERE ($1::text IS NULL OR status = $1)
         ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC, id DESC
         LIMIT $2 OFFSET $3`,
        [status, pageSize, (page - 1) * pageSize],
      )
      return { total, page, pageSize, requests: result.rows.map(publicAccessRequest) }
    } catch (error) {
      request.log.error({ err: error }, 'Admin access request list failed')
      return reply.code(503).send({ error: 'access_requests_unavailable', requestId: request.id })
    }
  })

  app.post<{ Params: { requestId: string } }>('/api/admin/access-requests/:requestId/review', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200 || !access.session) return sendAdminAccessError(request, reply, access.status)
    if (!JOB_ID_RE.test(request.params.requestId)) return reply.code(400).send({ error: 'access_request_id_invalid' })
    const parsed = reviewBodySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'access_request_decision_invalid', requestId: request.id })
    try {
      const current = await loadAccessRequest(pool!, request.params.requestId)
      if (!current) return reply.code(404).send({ error: 'access_request_not_found' })
      if (current.status !== 'pending') return reply.code(409).send({ error: 'access_request_already_decided', request: publicAccessRequest(current) })
      const updated = await applyAccessRequestDecision(pool!, {
        requestId: current.id,
        decision: parsed.data.decision,
        operatorUnionId: access.session.unionId,
        operatorName: access.session.name,
      })
      if (!updated) {
        const latest = await loadAccessRequest(pool!, request.params.requestId)
        if (!latest) return reply.code(404).send({ error: 'access_request_not_found' })
        return reply.code(409).send({ error: 'access_request_already_decided', request: publicAccessRequest(latest) })
      }
      return { request: publicAccessRequest(updated) }
    } catch (error) {
      request.log.error({ err: error, requestId: request.params.requestId }, 'Admin access request review failed')
      return reply.code(503).send({ error: 'access_request_review_failed', requestId: request.id })
    }
  })
}
