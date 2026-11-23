import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'

export type AttachmentDenial = { status: number; error: string }
type LoadedAttachmentOrder = {
  pool: Pool
  session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>
  payload: unknown
}
export async function loadProductionAttachmentOrder(
  request: FastifyRequest<{ Params: { orderId: string } }>, config: AppConfig,
  pool: Pool | null, notFound: string,
): Promise<AttachmentDenial | LoadedAttachmentOrder> {
  const session = await getSessionUser(request, config, pool)
  if (!session) return { status: 401, error: 'unauthenticated' } as const
  if (!pool) return { status: 503, error: 'database_not_configured' } as const
  const roles = await getProductionWorkspaceRoles(pool, session)
  if (!hasProductionWorkspaceAccess(roles)) return { status: 403, error: 'production_workspace_forbidden' } as const
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.params.orderId)) {
    return { status: 404, error: notFound }
  }
  const conditions = ['po.id = $1', 'po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
  const values: Array<string | number | string[]> = [request.params.orderId]
  applyProductionVisibility(conditions, values, roles, session.unionId)
  const result = await pool.query<{ id: string; payload: unknown }>(
    `SELECT po.id, po.payload FROM production_orders po WHERE ${conditions.join(' AND ')} LIMIT 1`, values,
  )
  if (!result.rows[0]) return { status: 404, error: notFound } as const
  return { pool, session, payload: result.rows[0].payload }
}

export function sameAttachmentSession(
  before: { unionId: string; userId: string | null; actingAsRole?: string | null },
  after: { unionId: string; userId: string | null; actingAsRole?: string | null },
) {
  return before.unionId === after.unionId && before.userId === after.userId
    && (before.actingAsRole || null) === (after.actingAsRole || null)
}

/** Route-local onSend runs after disk, remote and preview/cache work, including video ranges. */
export function productionAttachmentResponseGuard() {
  const checks = new WeakMap<FastifyRequest, () => Promise<AttachmentDenial | null>>()
  return {
    remember(request: FastifyRequest, check: () => Promise<AttachmentDenial | null>) { checks.set(request, check) },
    async onSend(request: FastifyRequest, reply: FastifyReply, payload: unknown) {
      if (![200, 206, 304, 416].includes(reply.statusCode)) return payload
      let denial: AttachmentDenial | null
      try {
        const check = checks.get(request)
        denial = check ? await check() : { status: 404, error: 'feishu_attachment_not_found' }
      } catch (error) {
        request.log.error({ err: error }, 'Production attachment final authorization failed')
        denial = { status: 500, error: 'production_attachment_unavailable' }
      } finally { checks.delete(request) }
      if (!denial) return payload
      reply.code(denial.status).type('application/json; charset=utf-8')
        .header('cache-control', 'private, no-store')
        .removeHeader('content-disposition').removeHeader('content-length')
        .removeHeader('content-range').removeHeader('accept-ranges')
        .removeHeader('etag').removeHeader('server-timing')
      return JSON.stringify({ error: denial.error })
    },
  }
}
