import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { canCreateProductionOrder, getProductionWorkspaceRoles, productionSeesAll, hasProductionWorkspaceAccess } from './production-order-access.js'
import { getProductionRecordFieldAccess, getProductionFieldActionKeys, productionPolicyReader } from './production-same-owner-access.js'
import { productionUpdateFields } from './production-order-fields.js'
import { enqueueProductionUpdate } from './production-order-updates.js'
import { updateProductionAssignmentWorkflow } from './production-assignment-workflow.js'
import { inlineAssignmentPayload, productionInlineAssignmentSchema } from './production-assignment-inline.js'
import { productionActorOwnsBothFields, productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { canAccessTestRecord } from './test-record-scope.js'
import { productionProductImagesChoiceEditable } from '../../shared/production-order-workflow.js'
import { diffProductionContractChanges, enqueueProductionContractChangeNotifications } from './contract-change-list.js'
import { syncProductionContractChangesToLinkedChain } from './production-contract-sync.js'

const schema = z.object({ orderType: z.enum(['样品', '大货']), orderQuantity: z.number().finite().nonnegative(), urgency: z.enum(['紧急', '正常交期']), needsCadConfirmation: z.boolean().optional(), needsProductImages: z.boolean().optional(), needsMold: z.boolean().optional() })

export async function registerProductionAssignmentDraftRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.patch<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/assignment-draft', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!z.string().uuid().safeParse(request.params.orderId).success) return reply.code(400).send({ error: 'production_order_action_invalid' })
    const parsed = z.union([productionInlineAssignmentSchema, schema]).safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'production_order_action_invalid' })
    let roles: Set<string> = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_order_action_forbidden' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query<{ salesperson_union_id: string | null; handler_union_id: string | null; workflow_status: string | null; feishu_record_id: string | null; order_type: string | null; payload: Record<string, unknown>; void_status: string | null; shipped: string | null; remake_result: string | null }>(`SELECT po.salesperson_union_id, po.handler_union_id, po.workflow_status, po.feishu_record_id, po.order_type, po.payload, po.void_status, po.shipped, po.remake_result FROM production_orders po WHERE po.id = $1 AND po.deleted_at IS NULL AND ${productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)} FOR UPDATE OF po`, [request.params.orderId])
      const row = result.rows[0]
      roles = await getProductionWorkspaceRoles(productionPolicyReader(client.query.bind(client)), session)
      if (!hasProductionWorkspaceAccess(roles)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      const handlerId = row?.handler_union_id || (typeof row?.payload?.handlerId === 'string' ? row.payload.handlerId : null)
      if (!row || !canAccessTestRecord(row, session.unionId) || (!productionSeesAll(roles) && row.salesperson_union_id !== session.unionId)) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
      const currentKeys = await getProductionFieldActionKeys(productionPolicyReader(client.query.bind(client)), session, 'confirm_order')
      const access = await getProductionRecordFieldAccess(productionPolicyReader(client.query.bind(client)), session, roles, row.salesperson_union_id, handlerId ?? undefined, currentKeys)
      roles = access.roles
      const workspaceEditor = roles.has('workspace_editor')
      if (!access.actionKeys.has('production.order.edit_sales') || !workspaceEditor && (!canCreateProductionOrder(roles) || !access.actionKeys.has('production.confirm_order') || !roles.has('super_admin') && row.salesperson_union_id !== session.unionId)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      const sameOwnerFollower = productionActorOwnsBothFields(row.salesperson_union_id, handlerId, session.unionId)
      const workflowStatus = productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, handlerId) ? '待确认供应商' : row.workflow_status
      if (!workspaceEditor && !sameOwnerFollower && (workflowStatus !== '待指派跟单员' || row.void_status === '作废' || row.shipped === '已发货' || row.remake_result === '确认退货')) throw Object.assign(new Error('production_order_sales_fields_locked'), { statusCode: 409 })
      const input = parsed.data
      if (input.needsProductImages !== undefined && (input.orderType ?? row.order_type) === '串珠款') throw Object.assign(new Error('production_order_action_invalid'), { statusCode: 400 })
      if (input.needsProductImages !== undefined && !productionProductImagesChoiceEditable(workflowStatus)) throw Object.assign(new Error('production_order_sales_fields_locked'), { statusCode: 409 })
      const payload = 'inline' in input ? inlineAssignmentPayload(row.payload ?? {}, input, row.order_type) : { ...(row.payload ?? {}) }
      if (!('inline' in input)) {
        updateProductionAssignmentWorkflow(payload, input)
        Object.assign(payload, { orderType: [input.orderType], orderQuantity: input.orderQuantity, urgency: input.urgency })
      }
      const nextOrderType = input.orderType ?? row.order_type
      const changeList = diffProductionContractChanges(
        { orderType: row.order_type, payload: row.payload },
        { orderType: nextOrderType, payload },
      )
      const auditId = crypto.randomUUID()
      await client.query(`UPDATE production_orders SET order_type = $2, payload = $3, sync_status = CASE WHEN feishu_record_id IS NOT NULL THEN 'pending' ELSE sync_status END WHERE id = $1`, [request.params.orderId, nextOrderType, payload])
      await client.query(`INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, $3, 'production_order.save_assignment_draft', 'production_order', $4, $5, $6, 'web')`, [auditId, session.userId, session.actingAsRole ?? null, request.params.orderId, row.payload, changeList.length ? { ...payload, _changeList: changeList } : payload])
      await enqueueProductionUpdate(client, request.params.orderId, row.feishu_record_id, productionUpdateFields({ orderType: input.orderType, orderQuantity: input.orderQuantity, urgency: input.urgency }))
      if (changeList.length > 0 && workflowStatus !== '待指派跟单员') {
        const linkedSync = await syncProductionContractChangesToLinkedChain(client, config, {
          orderId: request.params.orderId,
          feishuRecordId: row.feishu_record_id,
          orderType: nextOrderType,
          beforePayload: row.payload,
          afterPayload: payload,
          changes: changeList,
        })
        await enqueueProductionContractChangeNotifications(client, config, {
          orderId: request.params.orderId,
          changes: changeList,
          operatorUnionId: session.unionId,
          operatorName: session.name,
          eventKey: auditId,
          salespersonUnionId: row.salesperson_union_id,
          followerUnionId: handlerId,
          quoterUnionId: linkedSync.quoterUnionId,
          beforePurchaserUnionId: linkedSync.beforePurchaserUnionId,
          afterPurchaserUnionId: linkedSync.afterPurchaserUnionId,
          beforeSupplierName: linkedSync.beforeSupplierName,
          afterSupplierName: linkedSync.afterSupplierName,
          beforeContractStatus: linkedSync.beforeContractStatus,
          afterContractStatus: linkedSync.afterContractStatus,
        })
      }
      await client.query('COMMIT')
      return { id: request.params.orderId, saved: true }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Assignment draft save failed')
      const status = (error as { statusCode?: number }).statusCode ?? 500
      return reply.code(status).send({ error: status < 500 && error instanceof Error ? error.message : 'production_assignment_draft_failed', requestId: request.id })
    } finally { client.release() }
  })
}
