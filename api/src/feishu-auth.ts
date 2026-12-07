import { getDataTablePermissions } from './data-table-permissions.js'
import { randomBytes } from 'node:crypto'
import { fetchWithTimeout } from '../../shared/http.js'
import { readResponseBufferWithLimit } from './response-body.js'
import { MAX_IMAGE_UPLOAD_BYTES } from '../../shared/upload-limits.js'
import '@fastify/cookie'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { z } from 'zod'
import { isScopedWorkspaceRole, normalizePersonnelWorkspaceScopes, workspaceScopeAllowsRole } from '../../shared/workspace-scopes.js'
import { personnelWorkspaceScopesSql } from './personnel-workspace-scopes.js'
import { parseFeishuJson } from './feishu-json.js'
import { currentSuperAdminSql, hasCurrentSuperAdminRole } from './session-authorization.js'

export { getTenantAccessToken, invalidateTenantAccessToken } from './feishu-tenant-token.js'

const FEISHU_API = 'https://open.feishu.cn/open-apis'
const STATE_TTL_MS = 10 * 60 * 1000
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const OAUTH_STATE_COOKIE_SUFFIX = '_oauth_state'

export type FeishuUser = {
  unionId: string
  name: string
  enName?: string
  email?: string
  avatarUrl?: string
}

const SWITCHABLE_ROLE_CODES = new Set(['sales', 'quoter', 'design_dev', 'boss', 'purchaser', 'order_follower', 'production_closer', 'workspace_reader', 'workspace_editor'])
const oauthQuerySchema = z.object({ code: z.string().max(2_000).optional(), state: z.string().max(200).optional(), error: z.string().max(200).optional() })
const actingRoleSchema = z.object({ roleCode: z.string().max(80).nullable().optional() })

function oauthStateCookieName(config: AppConfig) {
  return `${config.AUTH_SESSION_COOKIE}${OAUTH_STATE_COOKIE_SUFFIX}`
}

function clearOAuthStateCookie(config: AppConfig, reply: { clearCookie: (name: string, options: { path: string }) => unknown }) {
  reply.clearCookie(oauthStateCookieName(config), { path: '/api/auth/feishu' })
  reply.clearCookie(`${config.AUTH_SESSION_COOKIE}_oauth_recovery`, { path: '/api/auth/feishu' })
}

function isConfigured(config: AppConfig) {
  return Boolean(config.FEISHU_APP_ID && config.FEISHU_APP_SECRET)
}

export function getOAuthRedirectUri(config: AppConfig, request?: FastifyRequest) {
  if (config.FEISHU_OAUTH_REDIRECT_URI) return config.FEISHU_OAUTH_REDIRECT_URI
  if (config.PUBLIC_BASE_URL && !config.PUBLIC_BASE_URL.includes('replace-with-your-frp-domain')) {
    return `${config.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/auth/feishu/callback`
  }
  if (config.NODE_ENV === 'production') throw new Error('feishu_oauth_redirect_not_configured')
  if (request) {
    const proto = String(request.headers['x-forwarded-proto'] ?? request.protocol).split(',')[0]
    const host = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? `127.0.0.1:${config.API_PORT}`).split(',')[0]
    return `${proto}://${host}/api/auth/feishu/callback`
  }
  return `http://127.0.0.1:${config.API_PORT}/api/auth/feishu/callback`
}

async function feishuJson<T>(config: AppConfig, url: string, init: RequestInit, topLevel = false): Promise<T> {
  const response = await fetchWithTimeout(url, init, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  return parseFeishuJson<T>(response, { topLevel, dataObject: true, missingDataCode: 'Feishu response did not include expected data' })
}

export type SessionUser = {
  unionId: string
  name: string
  userId: string | null
  avatarUrl: string | null
  actingAsRole: string | null
  grayEnabled: boolean
}

// One-shot handoff from preValidation hooks (e.g. business-record-id resolution)
// to the immediately following route handler. Consumed once and deleted so
// long-lived SSE streams and post-wait revalidations always query fresh DB state.
const preValidatedSessions = new WeakMap<FastifyRequest, { pool: object; sessionId: string; user: SessionUser | null }>()

function isPoolClient(pool: Pick<Pool, 'query'>): boolean {
  return 'release' in pool && typeof (pool as { release?: unknown }).release === 'function'
}

export async function getSessionUnionId(request: FastifyRequest, config: AppConfig, pool: Pool | null) {
  const user = await getSessionUser(request, config, pool)
  return user?.unionId ?? null
}

async function querySessionUser(sessionId: string, pool: Pick<Pool, 'query'>): Promise<SessionUser | null> {
  const result = await pool.query<{
    union_id: string
    name: string
    user_id: string | null
    avatar_url: string | null
    acting_as_role: string | null
    gray_enabled: boolean
  }>(
    `SELECT s.union_id, s.name, s.avatar_url, s.acting_as_role, u.id AS user_id, u.gray_enabled
     FROM auth_sessions s
     JOIN users u ON u.feishu_union_id = s.union_id AND u.is_active = true
     WHERE s.id = $1 AND s.expires_at > clock_timestamp()
       AND (NULLIF(s.acting_as_role, '') IS NULL OR ${currentSuperAdminSql('u.id')})`,
    [sessionId],
  )
  const row = result.rows[0]
  if (!row) return null
  return {
    unionId: row.union_id,
    name: row.name,
    userId: row.user_id,
    avatarUrl: row.avatar_url,
    actingAsRole: row.acting_as_role,
    grayEnabled: true,
  }
}

export async function primeRequestSession(request: FastifyRequest, config: AppConfig, pool: Pick<Pool, 'query'> | null): Promise<SessionUser | null> {
  if (!pool) return null
  const sessionId = request.cookies?.[config.AUTH_SESSION_COOKIE]
  if (!sessionId) return null
  const user = await querySessionUser(sessionId, pool)
  if (!isPoolClient(pool)) {
    preValidatedSessions.set(request, { pool, sessionId, user })
  }
  return user ? { ...user } : null
}

export async function getSessionUser(request: FastifyRequest, config: AppConfig, pool: Pick<Pool, 'query'> | null): Promise<SessionUser | null> {
  if (!pool) return null
  const sessionId = request.cookies?.[config.AUTH_SESSION_COOKIE]
  if (!sessionId) return null
  if (!isPoolClient(pool)) {
    const primed = preValidatedSessions.get(request)
    if (primed) {
      preValidatedSessions.delete(request)
      if (primed.pool === pool && primed.sessionId === sessionId) {
        return primed.user ? { ...primed.user } : null
      }
    }
  }
  return querySessionUser(sessionId, pool)
}

async function exchangeCode(config: AppConfig, code: string) {
  const appAccess = await feishuJson<{ app_access_token: string }>(config, `${FEISHU_API}/auth/v3/app_access_token/internal`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app_id: config.FEISHU_APP_ID, app_secret: config.FEISHU_APP_SECRET }),
  }, true)
  return feishuJson<{ access_token: string }>(config, `${FEISHU_API}/authen/v1/access_token`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${appAccess.app_access_token}` },
    body: JSON.stringify({ grant_type: 'authorization_code', code }),
  })
}

async function fetchUser(config: AppConfig, accessToken: string) {
  const raw = await feishuJson<{ union_id?: string; name: string; en_name?: string; email?: string; avatar_url?: string }>(config, `${FEISHU_API}/authen/v1/user_info`, {
    headers: { authorization: `Bearer ${accessToken}` },
  })
  if (!raw.union_id) throw new Error('Feishu user_info did not include union_id')
  return { unionId: raw.union_id, name: raw.name, enName: raw.en_name, email: raw.email, avatarUrl: raw.avatar_url } satisfies FeishuUser
}

async function upsertLocalUser(pool: Pool, user: FeishuUser) {
  const result = await pool.query<{ is_active: boolean }>(
    `INSERT INTO users (feishu_union_id, name, email, avatar_url)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (feishu_union_id) DO UPDATE
       SET name = EXCLUDED.name, email = EXCLUDED.email, avatar_url = EXCLUDED.avatar_url, updated_at = now()
     RETURNING is_active`,
    [user.unionId, user.name, user.email ?? null, user.avatarUrl ?? null],
  )
  return result.rows[0]?.is_active ?? false
}

export async function registerFeishuAuth(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/auth/config', async (request, reply) => {
    try {
      return { configured: isConfigured(config), redirectUri: getOAuthRedirectUri(config, request) }
    } catch (error) {
      request.log.error({ err: error }, 'Feishu OAuth redirect is not configured')
      return reply.code(503).send({ error: 'feishu_oauth_redirect_not_configured', requestId: request.id })
    }
  })

  app.get<{ Params: { unionId: string } }>('/api/users/:unionId/avatar', async (request, reply) => {
    if (!await getSessionUser(request, config, pool)) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'auth_not_ready' })
    const result = await pool.query<{ avatar_url: string | null }>(
      'SELECT avatar_url FROM users WHERE feishu_union_id = $1',
      [request.params.unionId],
    )
    const avatarUrl = result.rows[0]?.avatar_url
    if (!avatarUrl) return reply.code(404).send({ error: 'avatar_not_found' })
    try {
      const parsed = new URL(avatarUrl)
      if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.feishucdn.com')) {
        return reply.code(404).send({ error: 'avatar_not_found' })
      }
      const response = await fetchWithTimeout(parsed, {}, config.EXTERNAL_REQUEST_TIMEOUT_MS)
      if (!response.ok) return reply.code(404).send({ error: 'avatar_not_found' })
      reply.header('cache-control', 'private, max-age=3600').type(response.headers.get('content-type') ?? 'image/*')
      return reply.send(await readResponseBufferWithLimit(response, MAX_IMAGE_UPLOAD_BYTES))
    } catch (error) {
      request.log.warn({ err: error, unionId: request.params.unionId }, 'Feishu avatar proxy failed')
      return reply.code(404).send({ error: 'avatar_not_found' })
    }
  })

  app.get('/api/auth/feishu/start', async (request, reply) => {
    if (!isConfigured(config) || !pool) return reply.code(503).send({ error: 'feishu_auth_not_configured' })
    let redirectUri: string
    try {
      redirectUri = getOAuthRedirectUri(config, request)
    } catch (error) {
      request.log.error({ err: error }, 'Feishu OAuth start rejected without a fixed redirect URI')
      return reply.code(503).send({ error: 'feishu_oauth_redirect_not_configured', requestId: request.id })
    }
    const state = randomBytes(24).toString('base64url')
    await pool.query('INSERT INTO oauth_states (state, expires_at) VALUES ($1, now() + ($2 * interval \'1 millisecond\'))', [state, STATE_TTL_MS])
    reply.setCookie(oauthStateCookieName(config), state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.NODE_ENV === 'production',
      path: '/api/auth/feishu',
      maxAge: STATE_TTL_MS / 1000,
    })
    if ((request.query as { recover?: string }).recover === '1') {
      reply.setCookie(`${config.AUTH_SESSION_COOKIE}_oauth_recovery`, state, {
        httpOnly: true, sameSite: 'lax', secure: config.NODE_ENV === 'production',
        path: '/api/auth/feishu', maxAge: STATE_TTL_MS / 1000,
      })
    } else {
      reply.clearCookie(`${config.AUTH_SESSION_COOKIE}_oauth_recovery`, { path: '/api/auth/feishu' })
    }
    const params = new URLSearchParams({ app_id: config.FEISHU_APP_ID!, redirect_uri: redirectUri, state })
    return reply.redirect(`https://open.feishu.cn/open-apis/authen/v1/authorize?${params}`)
  })

  app.get('/api/auth/feishu/callback', async (request, reply) => {
    clearOAuthStateCookie(config, reply)
    const parsedQuery = oauthQuerySchema.safeParse(request.query)
    if (!parsedQuery.success) {
      return reply.code(400).send({ error: 'invalid_oauth_state' })
    }
    const query = parsedQuery.data
    const expectedState = request.cookies?.[oauthStateCookieName(config)]
    if (!query.state || !expectedState || query.state !== expectedState || !pool) {
      return reply.code(400).send({ error: 'invalid_oauth_state' })
    }
    try {
      const state = await pool.query('DELETE FROM oauth_states WHERE state = $1 AND expires_at > now() RETURNING state', [query.state])
      if (!state.rowCount) return reply.code(400).send({ error: 'invalid_oauth_state' })
      if (query.error) return reply.code(400).send({ error: 'feishu_authorization_denied' })
      if (!query.code) return reply.code(400).send({ error: 'invalid_oauth_state' })
      const token = await exchangeCode(config, query.code)
      const user = await fetchUser(config, token.access_token)
      if (!await upsertLocalUser(pool, user)) return reply.code(403).send({ error: 'user_inactive' })
      const sessionId = randomBytes(32).toString('base64url')
      await pool.query(
        'INSERT INTO auth_sessions (id, union_id, name, en_name, email, avatar_url, expires_at, acting_as_role) VALUES ($1, $2, $3, $4, $5, $6, now() + ($7 * interval \'1 millisecond\'), NULL)',
        [sessionId, user.unionId, user.name, user.enName ?? null, user.email ?? null, user.avatarUrl ?? null, SESSION_TTL_MS],
      )
      reply.setCookie(config.AUTH_SESSION_COOKIE, sessionId, { httpOnly: true, sameSite: 'lax', secure: config.NODE_ENV === 'production', path: '/', maxAge: SESSION_TTL_MS / 1000 })
      const recovering = request.cookies?.[`${config.AUTH_SESSION_COOKIE}_oauth_recovery`] === expectedState
      return reply.redirect(recovering ? new URL('/auth/recovered', config.WEB_BASE_URL).toString() : config.WEB_BASE_URL)
    } catch (error) {
      request.log.error({ err: error }, 'Feishu OAuth callback failed')
      return reply.code(502).send({ error: 'feishu_oauth_failed' })
    }
  })

  app.get('/api/auth/me', async (request, reply) => {
    reply.header('cache-control', 'no-store')
    if (!pool) return reply.code(503).send({ error: 'auth_not_ready' })
    const sessionId = request.cookies?.[config.AUTH_SESSION_COOKIE]
    const user = sessionId
      ? (await pool.query<{ union_id: string; user_id: string | null; name: string; en_name: string | null; email: string | null; avatar_url: string | null; acting_as_role: string | null; gray_enabled: boolean }>(
        `SELECT s.union_id, u.id AS user_id, s.name, s.en_name, s.email, s.avatar_url, s.acting_as_role, u.gray_enabled
         FROM auth_sessions s
         JOIN users u ON u.feishu_union_id = s.union_id AND u.is_active = true
         WHERE s.id = $1 AND s.expires_at > clock_timestamp()
           AND (NULLIF(s.acting_as_role, '') IS NULL OR ${currentSuperAdminSql('u.id')})`, [sessionId],
      )).rows[0]
      : undefined
    if (!user) return reply.code(401).send({ error: 'unauthenticated' })
    const roles = await pool.query<{ code: string; name: string; workspace: string | null; action_key: string | null; field_key: string | null; effect: 'allow' | 'deny' | null; workspace_scopes?: unknown }>(
      `SELECT DISTINCT r.code, r.name, p.workspace, p.action_key, p.field_key, p.effect,
         ${personnelWorkspaceScopesSql('u.id')} AS workspace_scopes
       FROM role_assignments ra
       JOIN users u ON u.id = ra.user_id AND u.feishu_union_id = $1 AND u.is_active = true
       JOIN roles r ON r.id = ra.role_id
       LEFT JOIN permission_policies p
         ON p.role_code = COALESCE($2::text, r.code)
        AND p.is_published = true
        AND p.effect = 'allow'
        AND NOT EXISTS (
          SELECT 1 FROM permission_policies deny
           WHERE deny.workspace = p.workspace
             AND deny.role_code = p.role_code
             AND deny.action_key IS NOT DISTINCT FROM p.action_key
             AND deny.field_key IS NOT DISTINCT FROM p.field_key
             AND deny.work_identity IS NOT DISTINCT FROM p.work_identity
             AND deny.record_status IS NOT DISTINCT FROM p.record_status
             AND deny.effect = 'deny'
             AND deny.is_published = true
        )
       WHERE ra.is_active = true
       ORDER BY r.code, p.workspace, p.action_key, p.field_key`,
      [user.union_id, user.acting_as_role],
    )
    const roleItems: Array<{ code: string; name: string }> = []
    const permissions: Array<{ workspace: string; actionKey: string | null; fieldKey: string | null; effect: 'allow' }> = []
    const workspaceScopes = normalizePersonnelWorkspaceScopes(roles.rows[0]?.workspace_scopes)
    for (const row of roles.rows) {
      if (row.code && row.name && !roleItems.some((item) => item.code === row.code)) roleItems.push({ code: row.code, name: row.name })
      const effectiveRole = user.acting_as_role || row.code
      if (isScopedWorkspaceRole(effectiveRole) && (
        !roles.rows.some((assigned) => assigned.code === effectiveRole)
        || !workspaceScopeAllowsRole(workspaceScopes, effectiveRole, row.workspace)
      )) continue
      if (row.workspace && !permissions.some((item) => item.workspace === row.workspace && item.actionKey === row.action_key && item.fieldKey === row.field_key)) {
        permissions.push({ workspace: row.workspace, actionKey: row.action_key, fieldKey: row.field_key, effect: 'allow' })
      }
    }
    const tablePermissions = await getDataTablePermissions(pool, { unionId: user.union_id, actingAsRole: user.acting_as_role })
    const effectivePermissions = permissions.filter((item) => !(item.workspace === 'data' && item.actionKey === 'workspace.access'))
    if ([...tablePermissions.values()].some((item) => item.canRead)) effectivePermissions.push({ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' })
    return { user: { unionId: user.union_id, name: user.name, enName: user.en_name, email: user.email, avatarUrl: user.avatar_url, grayEnabled: true, roles: roleItems, workspaceScopes, permissions: effectivePermissions, actingRoleCode: user.acting_as_role } }
  })

  app.post<{ Body: { roleCode?: string | null } }>('/api/auth/acting-role', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsedBody = actingRoleSchema.safeParse(request.body ?? {})
    if (!parsedBody.success) return reply.code(400).send({ error: 'invalid_acting_role' })
    const roleCode = parsedBody.data.roleCode ?? null
    if (roleCode !== null && (typeof roleCode !== 'string' || !SWITCHABLE_ROLE_CODES.has(roleCode))) {
      return reply.code(400).send({ error: 'invalid_acting_role' })
    }
    const client = await pool.connect()
    let discard = false
    const onError = () => { discard = true }
    client.on?.('error', onError)
    try {
      await client.query('BEGIN')
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [session.userId])
      const current = await getSessionUser(request, config, client)
      if (!current || current.userId !== session.userId || !await hasCurrentSuperAdminRole(client, current.userId)) {
        await client.query('ROLLBACK').catch(() => { discard = true })
        return reply.code(403).send({ error: 'super_admin_required' })
      }
      const changed = await client.query(
        'UPDATE auth_sessions SET acting_as_role = $2 WHERE id = $1 AND union_id = $3 AND expires_at > clock_timestamp()',
        [request.cookies?.[config.AUTH_SESSION_COOKIE], roleCode, current.unionId],
      )
      if (changed.rowCount !== 1) {
        await client.query('ROLLBACK').catch(() => { discard = true })
        return reply.code(401).send({ error: 'unauthenticated' })
      }
      await client.query(
        `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source)
         VALUES (gen_random_uuid(), $1, 'auth.acting_role', 'user', $2, $3, $4, 'web')`,
        [current.userId, current.userId, { actingAsRole: current.actingAsRole ?? null }, { actingAsRole: roleCode }],
      )
      await client.query('COMMIT')
      return { actingRoleCode: roleCode }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true })
      request.log.error({ err: error }, 'Role simulation save failed')
      return reply.code(503).send({ error: 'acting_role_unavailable' })
    } finally {
      client.removeListener?.('error', onError)
      client.release(discard)
    }
  })

  app.post('/api/auth/logout', async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const sessionId = request.cookies?.[config.AUTH_SESSION_COOKIE]
    if (sessionId) {
      if (!pool) return reply.code(503).send({ error: 'auth_not_ready' })
      try {
        await pool.query('DELETE FROM auth_sessions WHERE id = $1', [sessionId])
      } catch (error) {
        request.log.error({ err: error }, 'Session sign-out failed')
        return reply.code(503).send({ error: 'auth_not_ready' })
      }
    }
    reply.clearCookie(config.AUTH_SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: config.NODE_ENV === 'production', path: '/' })
    clearOAuthStateCookie(config, reply)
    return { ok: true }
  })
}


