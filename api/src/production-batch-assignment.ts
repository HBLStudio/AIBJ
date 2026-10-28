import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { MAX_BATCH_ASSIGNMENT, productionBatchAssignmentMissing } from '../../shared/production-batch-assignment.js'
import { productionNeedsCadConfirmation } from '../../shared/production-entry.js'
import { productionNextStatus } from '../../shared/production-order-workflow.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { canCreateProductionOrder, getProductionWorkspaceRoles, productionSeesAll } from './production-order-access.js'
import { assignProductionHandler } from './production-order-assignment.js'
import { enqueueProductionUpdate } from './production-order-updates.js'
import { notifyProductionAction } from './production-order-notifications.js'
import { businessRecordIdSql } from './business-record-ids.js'

const schema = z.object({ ids: z.array(z.string().uuid()).min(1).max(MAX_BATCH_ASSIGNMENT), handlerId: z.string().trim().min(1).max(200), submit: z.boolean() })
type Row = { id: string; business_id: string | null; feishu_record_id: string | null; salesperson_union_id: string | null; workflow_status: string | null; order_type: string | null; payload: Record<string, unknown> | null; void_status?: string | null; remake_result?: string | null; shipped?: string | null }

export async function registerProductionBatchAssignmentRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/production-workspace/batch-assignment', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsed = schema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'production_batch_assignment_invalid' })
    const { handlerId, submit } = parsed.data
    const ids = [...new Set(parsed.data.ids)].sort()
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!canCreateProductionOrder(roles) || !await hasPolicyAction(pool, session, 'production', 'production.confirm_order')) return reply.code(403).send({ error: 'production_order_action_forbidden' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query<Row>(`SELECT po.id, ${businessRecordIdSql('production', 'po.id')} AS business_id, po.feishu_record_id, po.salesperson_union_id, po.workflow_status, po.order_type, po.payload, po.void_status, po.remake_result, po.shipped
        FROM production_orders po WHERE po.id::text = ANY($1::text[]) AND po.deleted_at IS NULL AND ${productionWorkspaceVisibleSql('po')}
          AND (NOT $2::boolean OR po.payload->>'origin' = 'test') ORDER BY po.id FOR UPDATE OF po`, [ids, config.PRODUCTION_WORKSPACE_TEST_ONLY])
      const rows = new Map(result.rows.map((row) => [row.id, row]))
      const problems: string[] = []
      for (const id of ids) {
        const row = rows.get(id)
        if (!row || (!productionSeesAll(roles) && row.salesperson_union_id !== session.unionId)) { problems.push(`${id}：记录不存在或无权操作`); continue }
        const label = row.business_id || row.id
        if (row.workflow_status !== '待指派跟单员' || row.void_status === '作废' || row.remake_result === '确认退货' || row.shipped === '已发货') { problems.push(`${label}：当前环节不可指派`); continue }
        if (submit) {
          const missing = productionBatchAssignmentMissing(row.order_type, row.payload ?? {})
          if (missing.length) problems.push(`${label}：缺少${missing.join('、')}`)
        }
      }
      if (problems.length) {
        await client.query('ROLLBACK')
        return reply.code(409).send({ error: 'production_batch_assignment_check_failed', details: problems.join('；'), requestId: request.id })
      }
      for (const id of ids) {
        const row = rows.get(id)!
        const payload = { ...(row.payload ?? {}) }
        const assignment = await assignProductionHandler(client, id, payload, {
          handlerId, orderType: row.order_type ?? undefined,
          orderQuantity: payload.orderQuantity == null ? null : Number(payload.orderQuantity),
          urgency: typeof payload.urgency === 'string' ? payload.urgency : undefined,
          needsCadConfirmation: typeof payload.needsCadConfirmation === 'boolean' ? payload.needsCadConfirmation : undefined,
          needsMold: typeof payload.needsMold === 'boolean' ? payload.needsMold : undefined,
        }, !submit, session.unionId)
        const status = submit ? productionNextStatus('confirm_order', undefined, row.order_type, false, productionNeedsCadConfirmation(payload)) : '待指派跟单员'
        await client.query(`UPDATE production_orders SET handler_union_id = $2, payload = $3, workflow_status = $4, sync_status = CASE WHEN feishu_record_id IS NOT NULL THEN 'pending' ELSE sync_status END WHERE id = $1`, [id, handlerId, payload, status])
        await client.query(`INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, $3, 'production_order', $4, $5, $6, 'web')`, [session.userId, session.actingAsRole ?? null, submit ? 'production_order.confirm_order' : 'production_order.save_handler', id, { status: row.workflow_status }, { handler_union_id: handlerId, workflow_status: status }])
        await enqueueProductionUpdate(client, id, row.feishu_record_id, assignment.patch)
      }
      await client.query('COMMIT')
      if (submit) for (const id of ids) await notifyProductionAction(pool, config, { orderId: id, action: 'confirm_order', actorUnionId: session.unionId })
      return { ids, submitted: submit }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Batch assignment failed')
      const status = (error as { statusCode?: number }).statusCode ?? 500
      return reply.code(status).send({ error: error instanceof Error && status < 500 ? error.message : 'production_batch_assignment_failed', requestId: request.id })
    } finally { client.release() }
  })
}
