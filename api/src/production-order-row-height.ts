import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { PRODUCTION_MIN_ROW_HEIGHT, PRODUCTION_MAX_ROW_HEIGHT } from '../../shared/production-row-height.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-order-workflow.js'
import { getSessionUser } from './feishu-auth.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'

const rowHeightSchema = z.object({ rowHeight: z.number().int().min(PRODUCTION_MIN_ROW_HEIGHT).max(PRODUCTION_MAX_ROW_HEIGHT) }).strict()

export async function registerProductionRowHeightRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.patch<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/row-height', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const parsed = rowHeightSchema.safeParse(request.body)
    if (!parsed.success || !z.uuid().safeParse(request.params.orderId).success) return reply.code(400).send({ error: 'invalid_production_row_height' })
    const conditions = ['po.id = $1', 'po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
    const values: Array<string | number | string[]> = [request.params.orderId, parsed.data.rowHeight, session.unionId]
    applyProductionVisibility(conditions, values, roles, session.unionId)
    try {
      // An atomic visibility-checked upsert also makes repeated saves idempotent.
      const result = await pool.query<{ row_height: number }>([
        'INSERT INTO system_settings (key, value, updated_at)',
        "SELECT 'production_row_height:' || po.id::text, jsonb_build_object('rowHeight', $2::int, 'updatedByUnionId', $3::text), now() FROM production_orders po WHERE " + conditions.join(' AND '),
        'ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
        "RETURNING value->'rowHeight' AS row_height",
      ].join('\n'), values)
      if (!result.rows.length) return reply.code(404).send({ error: 'production_order_not_found' })
      return { rowHeight: result.rows[0].row_height }
    } catch (error) {
      request.log.error({ err: error, orderId: request.params.orderId }, 'Production row height save failed')
      return reply.code(503).send({ error: 'production_row_height_save_failed' })
    }
  })
}
