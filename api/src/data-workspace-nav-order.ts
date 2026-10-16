import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import {
  applyDataWorkspaceNavOrder,
  parseDataWorkspaceNavOrderBody,
} from '../../shared/data-workspace-nav-order.js'
import { getSessionUser } from './feishu-auth.js'
import { getDataWorkspaceRoles, hasDataWorkspaceAccess } from './data-workspace-access.js'

export async function readDataWorkspaceNavOrder(pool: Pool): Promise<unknown> {
  const result = await pool.query<{ categories: unknown }>(
    `SELECT categories FROM data_workspace_nav_order WHERE id = true LIMIT 1`,
  )
  return result.rows[0]?.categories ?? null
}

export async function writeDataWorkspaceNavOrder(pool: Pool, categories: string[], unionId: string) {
  await pool.query(
    `INSERT INTO data_workspace_nav_order (id, categories, updated_by_union_id)
     VALUES (true, $1::jsonb, $2)
     ON CONFLICT (id) DO UPDATE
       SET categories = EXCLUDED.categories,
           updated_by_union_id = EXCLUDED.updated_by_union_id`,
    [JSON.stringify(categories), unionId],
  )
}

export async function listDataWorkspaceTablesWithNavOrder<T extends { category: string }>(
  pool: Pool,
  tables: T[],
): Promise<T[]> {
  const saved = await readDataWorkspaceNavOrder(pool)
  return applyDataWorkspaceNavOrder(tables, saved)
}

export async function registerDataWorkspaceNavOrderRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const requireAccess = async (request: Parameters<typeof getSessionUser>[0], reply: { code: (status: number) => { send: (body: unknown) => unknown } }) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) {
      reply.code(401).send({ error: 'unauthenticated' })
      return null
    }
    if (!pool) {
      reply.code(503).send({ error: 'database_not_configured' })
      return null
    }
    const roles = await getDataWorkspaceRoles(pool, session)
    if (!hasDataWorkspaceAccess(roles) || !session.unionId) {
      reply.code(403).send({ error: 'data_workspace_forbidden' })
      return null
    }
    return { session, pool, unionId: session.unionId }
  }

  app.put('/api/data/nav-order', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    const parsed = parseDataWorkspaceNavOrderBody(request.body)
    if (!parsed.ok) return reply.code(400).send({ error: parsed.error, requestId: request.id })
    try {
      await writeDataWorkspaceNavOrder(access.pool, parsed.categories, access.unionId)
      return { categories: parsed.categories }
    } catch (error) {
      request.log.error({ err: error }, 'Data workspace nav order save failed')
      return reply.code(500).send({ error: 'data_workspace_nav_order_unavailable', requestId: request.id })
    }
  })
}
