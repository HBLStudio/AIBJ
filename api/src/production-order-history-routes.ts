import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { productionCurrentQuoteLateralSql } from './production-order-list-query.js'
import { mapProductionHistoryEntry, productionHistoryPeopleIds, type HistoryAuditRow } from './production-order-history.js'
import { canSeeProductionConfirmedLaborFee } from '../../shared/production-list-fields.js'
import { registerProductionHistoryMediaRoute } from './production-order-history-media.js'

const querySchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) })
const pageSize = 50

export async function registerProductionHistoryRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerProductionHistoryMediaRoute(app, config, pool)
  app.get<{ Params: { orderId: string }; Querystring: { page?: string } }>('/api/production-workspace/:orderId/history', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const query = querySchema.safeParse(request.query)
    if (!query.success || !z.string().uuid().safeParse(request.params.orderId).success) return reply.code(400).send({ error: 'production_history_query_invalid' })
    try {
      const roles = await getProductionWorkspaceRoles(pool, session)
      if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
      const conditions = ['po.id = $1', 'po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
      const values: Array<string | number | string[]> = [request.params.orderId]
      applyProductionVisibility(conditions, values, roles, session.unionId)
      const record = await pool.query<{ id: string; current_quote_id: string | null; contract_exported_at: string | null }>(
        [
          'SELECT po.id, current_pq.id AS current_quote_id,',
          "(SELECT MAX(c.payload #>> '{fields,合同导出时间}') FROM supplier_contracts c",
          "WHERE c.production_quote_id = current_pq.id AND c.deleted_at IS NULL AND current_pq.contract_status IN ('已下发', '已变更')) AS contract_exported_at",
          'FROM production_orders po', productionCurrentQuoteLateralSql('po'),
          'WHERE ' + conditions.join(' AND ') + ' LIMIT 1',
        ].join(' '), values,
      )
      const row = record.rows[0]
      if (!row) return reply.code(404).send({ error: 'production_order_not_found' })
      const access = {
        canSeeConfirmedLaborFee: canSeeProductionConfirmedLaborFee(roles),
        canSeeSupplier: roles.has('super_admin') || !roles.has('sales'),
        canSeeFollowerSku: roles.has('super_admin') || !roles.has('sales') || Boolean(row.contract_exported_at),
      }
      const audit = await pool.query<HistoryAuditRow>([
        'SELECT a.id::text, a.action, u.name AS actor_name, a.created_at::text, a.before_value, a.after_value',
        'FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id',
        "WHERE (a.entity_type = 'production_order' AND a.entity_id = $1)",
        "OR (a.entity_type = 'labor_fee_confirmation' AND a.action IN ('labor.submit_review', 'labor.withdraw_review', 'labor.approve', 'labor.withdraw_approval', 'labor.return', 'labor.return_to_follower', 'labor.urgent', 'labor.update_labor', 'labor.increase_labor')",
        'AND EXISTS (SELECT 1 FROM labor_fee_confirmations l WHERE l.id = a.entity_id AND l.production_quote_id = $2))',
        "OR (a.entity_type = 'supplier_contract' AND a.action = 'contract.export'",
        'AND EXISTS (SELECT 1 FROM supplier_contracts c WHERE c.id = a.entity_id AND c.production_quote_id = $2 AND c.deleted_at IS NULL))',
        'ORDER BY a.created_at DESC, a.id DESC LIMIT $3 OFFSET $4',
      ].join(' '), [row.id, row.current_quote_id, pageSize + 1, (query.data.page - 1) * pageSize])
      const rows = audit.rows.slice(0, pageSize)
      const peopleIds = productionHistoryPeopleIds(rows, access)
      const people = peopleIds.length ? await pool.query<{ feishu_union_id: string; name: string | null }>(
        'SELECT feishu_union_id, name FROM users WHERE feishu_union_id = ANY($1::text[])', [peopleIds],
      ) : { rows: [] }
      const names = new Map(people.rows.flatMap((person) => person.name ? [[person.feishu_union_id, person.name] as const] : []))
      return { entries: rows.map((entry) => mapProductionHistoryEntry(entry, access, names, row.id)), page: query.data.page, hasMore: audit.rows.length > pageSize }
    } catch (error) {
      request.log.error({ err: error, orderId: request.params.orderId }, 'Production history read failed')
      return reply.code(500).send({ error: 'production_history_unavailable', requestId: request.id })
    }
  })
}
