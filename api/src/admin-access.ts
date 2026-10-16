import type { FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'

export const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function requireSuperAdmin(request: FastifyRequest, config: AppConfig, pool: Pool | null) {
  if (!pool) return { session: null, status: 503 as const }
  try {
    const session = await getSessionUser(request, config, pool)
    if (!session) return { session: null, status: 401 as const }
    if (!await hasPolicyAction(pool, session, 'operations', 'workspace.access')) return { session: null, status: 403 as const }
    return { session, status: 200 as const }
  } catch (error) {
    request.log.error({ err: error }, 'Admin access check failed')
    return { session: null, status: 503 as const }
  }
}

export function sendAdminAccessError(
  request: FastifyRequest,
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  status: 401 | 403 | 503,
) {
  if (status === 503) return reply.code(status).send({ error: 'admin_access_unavailable', requestId: request.id })
  return reply.code(status).send({ error: status === 401 ? 'unauthenticated' : 'operations_access_forbidden' })
}

export function parseLimit(value: unknown, fallback = 50) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) ? Math.min(100, Math.max(1, parsed)) : fallback
}

export function parsePage(value: unknown) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) ? Math.min(10_000, Math.max(1, parsed)) : 1
}

export function escapeLike(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}
