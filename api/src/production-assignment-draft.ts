import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { canCreateProductionOrder, getProductionWorkspaceRoles, productionSeesAll } from './production-order-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { productionUpdateFields } from './production-order-fields.js'
import { enqueueProductionUpdate } from './production-order-updates.js'

const schema = z.object({ orderType: z.enum(['样品', '大货']), orderQuantity: z.number().finite().nonnegative(), urgency: z.enum(['紧急', '正常交期']), needsCadConfirmation: z.boolean().optional(), needsMold: z.boolean().optional() })

export async function registerProductionAssignmentDraftRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.patch<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/assignment-draft', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!z.string().uuid().safeParse(request.params.orderId).success) return reply.code(400).send({ error: 'production_order_action_invalid' })
    const parsed = schema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'production_order_action_invalid' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!canCreateProductionOrder(roles) || !await hasPolicyAction(pool, session, 'production', 'production.confirm_order') || !await hasPolicyAction(pool, session, 'production', 'production.order.edit_sales')) return reply.code(403).send({ error: 'production_order_action_forbidden' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query<{ salesperson_union_id: string | null; workflow_status: string | null; feishu_record_id: string | null; payload: Record<string, unknown>; void_status: string | null; shipped: string | null; remake_result: string | null }>(`SELECT po.salesperson_union_id, po.workflow_status, po.feishu_record_id, po.payload, po.void_status, po.shipped, po.remake_result FROM production_orders po WHERE po.id = $1 AND po.deleted_at IS NULL AND ${productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)} FOR UPDATE OF po`, [request.params.orderId])
      const row = result.rows[0]
      if (!row || (!productionSeesAll(roles) && row.salesperson_union_id !== session.unionId)) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
      if (row.workflow_status !== '待指派跟单员' || row.void_status === '作废' || row.shipped === '已发货' || row.remake_result === '确认退货') throw Object.assign(new Error('production_order_sales_fields_locked'), { statusCode: 409 })
      const input = parsed.data
      const payload = { ...(row.payload ?? {}) }
      if (payload.workflowChoicesDeferred === true) {
        if (input.needsCadConfirmation === undefined) throw Object.assign(new Error('production_order_needs_cad_confirmation_required'), { statusCode: 400 })
        if (input.orderType === '大货' && input.needsMold === undefined) throw Object.assign(new Error('production_order_needs_mold_required'), { statusCode: 400 })
        payload.needsCadConfirmation = input.needsCadConfirmation
        payload.needsMold = input.orderType === '大货' ? input.needsMold : false
        delete payload.workflowChoicesDeferred
      }
      Object.assign(payload, { orderType: [input.orderType], orderQuantity: input.orderQuantity, urgency: input.urgency })
      await client.query(`UPDATE production_orders SET order_type = $2, payload = $3, sync_status = CASE WHEN feishu_record_id IS NOT NULL THEN 'pending' ELSE sync_status END WHERE id = $1`, [request.params.orderId, input.orderType, payload])
      await client.query(`INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, 'production_order.save_assignment_draft', 'production_order', $3, $4, $5, 'web')`, [session.userId, session.actingAsRole ?? null, request.params.orderId, row.payload, payload])
      await enqueueProductionUpdate(client, request.params.orderId, row.feishu_record_id, productionUpdateFields({ orderType: input.orderType, orderQuantity: input.orderQuantity, urgency: input.urgency }))
      await client.query('COMMIT')
      return { id: request.params.orderId, saved: true }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Assignment draft save failed')
      const status = (error as { statusCode?: number }).statusCode ?? 500
      return reply.code(status).send({ error: status < 500 && error instanceof Error ? error.message : 'production_batch_assignment_failed', requestId: request.id })
    } finally { client.release() }
  })
}
