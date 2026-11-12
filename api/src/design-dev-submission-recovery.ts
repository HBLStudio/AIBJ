import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { canCreateExcelProductionOrders } from '../../shared/labor-actions.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'

// Registered by the API entrypoint alongside startup diagnostics. Read the
// existing transaction receipt; never create, repair or infer orders by SKU.
export async function registerDesignDevSubmissionRecovery(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/labor-fee-confirmations/design-dev-orders/submission-result', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'design_dev_order_result_unavailable' })
      const roles = await getWorkspaceRoles(pool, session)
      if (!hasLaborWorkspaceAccess(roles) || !canCreateExcelProductionOrders(roles)
        || !await hasPolicyAction(pool, session, 'labor', 'labor.design_dev_order.create')) {
        return reply.code(403).send({ error: 'design_dev_order_forbidden' })
      }
      const key = request.headers['idempotency-key']
      if (typeof key !== 'string' || !/^[-A-Za-z0-9._:]{1,200}$/.test(key)) {
        return reply.code(400).send({ error: 'design_dev_order_idempotency_key_invalid' })
      }
      const { rows } = await pool.query<{ order_ids: string[] | null }>(
        `SELECT order_ids FROM design_dev_order_requests
          WHERE idempotency_key = $1 AND owner_union_id = $2`,
        [key, session.unionId],
      )
      // An uncommitted request is not visible. "absent" permits only a replay
      // with the original body/key; the existing create transaction serializes it.
      if (!rows[0]) return { state: 'absent' }
      if (!rows[0].order_ids?.length) return { state: 'pending' }
      return { state: 'completed', records: rows[0].order_ids.map((orderId) => ({ orderId })) }
    } catch (error) {
      request.log.error({ err: error }, 'Design development submission result lookup failed')
      return reply.code(503).send({ error: 'design_dev_order_result_unavailable', requestId: request.id })
    }
  })
}
