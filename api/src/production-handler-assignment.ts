import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { canCreateProductionOrder, getProductionWorkspaceRoles, productionSeesAll, hasProductionWorkspaceAccess } from './production-order-access.js'
import { getProductionRecordFieldAccess, getProductionFieldActionKeys, productionPolicyReader } from './production-same-owner-access.js'
import { assignProductionHandler } from './production-order-assignment.js'
import { enqueueProductionUpdate } from './production-order-updates.js'
import { productionActorOwnsBothFields, productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { canAccessTestRecord } from './test-record-scope.js'

const schema = z.object({ handlerId: z.string().trim().min(1).max(200).nullable() }).strict()
type Row = { id: string; feishu_record_id: string | null; salesperson_union_id: string | null; handler_union_id: string | null; workflow_status: string | null; order_type: string | null; payload: Record<string, unknown> | null; void_status: string | null; remake_result: string | null; shipped: string | null }

export async function registerProductionHandlerAssignmentRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.patch<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/handler-assignment', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!z.string().uuid().safeParse(request.params.orderId).success) return reply.code(400).send({ error: 'production_order_action_invalid' })
    const parsed = schema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'production_order_handler_invalid' })
    let roles: Set<string> = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_order_action_forbidden' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const selectSql = "SELECT po.id, po.feishu_record_id, po.salesperson_union_id, po.handler_union_id, po.workflow_status, po.order_type, po.payload, po.void_status, po.remake_result, po.shipped FROM production_orders po WHERE po.id = $1 AND po.deleted_at IS NULL AND " + productionWorkspaceVisibleSql('po') + " AND (NOT $2::boolean OR po.payload->>'origin' = 'test') FOR UPDATE OF po"
      const result = await client.query<Row>(selectSql, [request.params.orderId, config.PRODUCTION_WORKSPACE_TEST_ONLY])
      const row = result.rows[0]
      roles = await getProductionWorkspaceRoles(productionPolicyReader(client.query.bind(client)), session)
      if (!hasProductionWorkspaceAccess(roles)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      if (!row || !canAccessTestRecord(row, session.unionId) || (!productionSeesAll(roles) && row.salesperson_union_id !== session.unionId)) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
      if (row.workflow_status === '已结单') throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 409 })
      const currentKeys = await getProductionFieldActionKeys(productionPolicyReader(client.query.bind(client)), session, 'confirm_order')
      const access = await getProductionRecordFieldAccess(productionPolicyReader(client.query.bind(client)), session, roles, row.salesperson_union_id, row.handler_union_id || row.payload?.handlerId as string | undefined, currentKeys)
      roles = access.roles
      const workspaceEditor = roles.has('workspace_editor')
      if (!access.actionKeys.has('production.order.edit_sales') || !workspaceEditor && (!canCreateProductionOrder(roles) || !access.actionKeys.has('production.confirm_order') || !roles.has('super_admin') && row.salesperson_union_id !== session.unionId)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      const sameOwnerFollower = productionActorOwnsBothFields(row.salesperson_union_id, row.handler_union_id || (typeof row.payload?.handlerId === 'string' ? row.payload.handlerId : null), session.unionId)
      const workflowStatus = productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, row.handler_union_id || (typeof row.payload?.handlerId === 'string' ? row.payload.handlerId : null)) ? '待确认供应商' : row.workflow_status
      if (!workspaceEditor && !sameOwnerFollower && (workflowStatus !== '待指派跟单员' || row.void_status === '作废' || row.shipped === '已发货' || row.remake_result === '确认退货')) throw Object.assign(new Error('production_order_sales_fields_locked'), { statusCode: 409 })
      const payload = { ...(row.payload ?? {}) }
      const assignment = await assignProductionHandler(client, request.params.orderId, payload, { handlerId: parsed.data.handlerId }, true, session.unionId)
      const supplierStep = !workspaceEditor && productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, parsed.data.handlerId)
      const beadStep = row.order_type === '串珠款' && parsed.data.handlerId ? '待跟单填写SKU' : null
      const nextWorkflowStatus = beadStep || (supplierStep ? '待确认供应商' : null)
      await client.query("UPDATE production_orders SET handler_union_id = $2, payload = $3" + (nextWorkflowStatus ? ', workflow_status = $4' : '') + ", sync_status = CASE WHEN feishu_record_id IS NOT NULL THEN 'pending' ELSE sync_status END WHERE id = $1", [request.params.orderId, parsed.data.handlerId, payload, ...(nextWorkflowStatus ? [nextWorkflowStatus] : [])])
      await client.query("INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, 'production_order.save_handler', 'production_order', $3, $4, $5, 'web')", [session.userId, session.actingAsRole ?? null, request.params.orderId, { handler_union_id: row.handler_union_id, workflow_status: row.workflow_status }, { handler_union_id: parsed.data.handlerId, workflow_status: nextWorkflowStatus || row.workflow_status }])
      await enqueueProductionUpdate(client, request.params.orderId, row.feishu_record_id, assignment.patch)
      await client.query('COMMIT')
      return { id: request.params.orderId, saved: true }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Production handler assignment failed')
      const status = (error as { statusCode?: number }).statusCode ?? 500
      return reply.code(status).send({ error: error instanceof Error && status < 500 ? error.message : 'production_handler_assignment_failed', requestId: request.id })
    } finally { client.release() }
  })
}
