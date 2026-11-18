import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { canBatchUpdateLaborFinalResults } from '../../shared/labor-actions.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { listValidSupplierRoster } from './purchaser-users.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess } from './labor-workspace-access.js'

export async function registerLaborBatchSupplierRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/labor-fee-confirmations/batch/suppliers', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!await hasPolicyAction(pool, session, 'labor', 'labor.save')) return reply.code(403).send({ error: 'labor_edit_forbidden' })
    if (!canBatchUpdateLaborFinalResults(roles) || !session.userId) {
      return reply.code(403).send({ error: 'labor_batch_final_results_forbidden' })
    }
    const suppliers = await listValidSupplierRoster(pool)
    return { suppliers: suppliers.map(({ name }) => ({ name })) }
  })
}
