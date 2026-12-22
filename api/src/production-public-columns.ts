import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'

const endpoint = '/api/production-workspace/public-columns'
const fields = z.array(z.string().trim().min(1).max(100)).max(100)
const schema = z.object({
  requiredColumnsVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  order: fields.min(1), visible: fields.min(1), frozen: fields,
  widths: z.record(z.string().max(100), z.number().finite().min(40).max(2000)).refine((value) => Object.keys(value).length <= 100),
}).strict()

export async function registerProductionPublicColumnRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const access = async (request: FastifyRequest, reply: FastifyReply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) { reply.code(401).send({ error: 'unauthenticated' }); return null }
    if (!pool) { reply.code(503).send({ error: 'database_not_configured' }); return null }
    if (!hasProductionWorkspaceAccess(await getProductionWorkspaceRoles(pool, session))) { reply.code(403).send({ error: 'production_workspace_forbidden' }); return null }
    return { pool, unionId: session.unionId }
  }
  const failed = (request: FastifyRequest, reply: FastifyReply, error: unknown) => {
    request.log.error({ err: error }, 'Production public column preferences request failed')
    return reply.code(500).send({ error: 'production_public_columns_unavailable', requestId: request.id })
  }
  app.get(endpoint, async (request, reply) => {
    const auth = await access(request, reply)
    if (!auth) return
    try {
      const result = await auth.pool.query<{ columns: unknown }>('SELECT columns FROM production_public_column_preferences WHERE owner_union_id = $1', [auth.unionId])
      return { columns: result.rows[0]?.columns ?? null }
    } catch (error) { return failed(request, reply, error) }
  })
  app.put(endpoint, { bodyLimit: 32 * 1024 }, async (request, reply) => {
    const auth = await access(request, reply)
    if (!auth) return
    const parsed = schema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'production_public_columns_invalid' })
    try {
      const result = await auth.pool.query<{ columns: unknown }>(
        'INSERT INTO production_public_column_preferences (owner_union_id, columns) VALUES ($1, $2::jsonb) ON CONFLICT (owner_union_id) DO UPDATE SET columns = EXCLUDED.columns, updated_at = now() RETURNING columns',
        [auth.unionId, JSON.stringify(parsed.data)],
      )
      return { columns: result.rows[0].columns }
    } catch (error) { return failed(request, reply, error) }
  })
}
