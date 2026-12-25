import type { PoolClient } from 'pg'
import { payloadRecord, type Actor, type OrderRow } from './production-order-action-context.js'
import { productionUpdateFields } from './production-order-fields.js'
import { enqueueProductionUpdate } from './production-order-updates.js'
import { recordStateChangeRequest } from './production-state-changes.js'

// The caller has locked the order and checked ownership, policy and workflow state.
export async function archiveDirectlyVoidedProductionOrder(
  client: PoolClient,
  row: OrderRow,
  actor: Actor,
  reason?: string | null,
): Promise<{ id: string; deleted: boolean; copiedOrderId?: string; directVoid?: boolean } & Record<string, unknown>> {
  const now = new Date()
  const cleanReason = reason?.trim() || null
  const isUnassigned = (row.workflow_status ?? '待指派跟单员') === '待指派跟单员'
  const result = { id: row.id, deleted: false, directVoid: true, workflow_status: '已作废', void_status: '作废', void_confirmed_at: now, pause_status: null }
  const payload = payloadRecord(row.payload)
  const draftHandler = isUnassigned ? (row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null)) : null
  if (isUnassigned) {
    // A draft assignee must not gain order access when the order leaves the assignment step.
    await client.query(
      `UPDATE production_orders SET void_status = $3, void_confirmed_at = $2, workflow_status = $4,
         pause_status = NULL, handler_union_id = NULL, payload = (payload - 'handlerId') || $6::jsonb,
         sync_status = CASE WHEN $5 THEN 'pending' ELSE sync_status END
       WHERE id = $1 AND deleted_at IS NULL`,
      [row.id, now, result.void_status, result.workflow_status, Boolean(row.feishu_record_id),
        draftHandler ? { voidedAssignmentDraft: draftHandler } : {}],
    )
  } else {
    await client.query(
      `UPDATE production_orders SET void_status = $3, void_confirmed_at = $2, workflow_status = $4,
         pause_status = NULL,
         sync_status = CASE WHEN $5 THEN 'pending' ELSE sync_status END
       WHERE id = $1 AND deleted_at IS NULL`,
      [row.id, now, result.void_status, result.workflow_status, Boolean(row.feishu_record_id)],
    )
  }
  await recordStateChangeRequest(client, {
    orderId: row.id,
    changeType: 'void',
    status: 'direct_voided',
    workflowStatusBefore: row.workflow_status,
    actorUnionId: actor.unionId,
    actorName: actor.name,
    reason: cleanReason,
    now,
  })
  if (cleanReason && !isUnassigned) {
    await client.query(
      `INSERT INTO production_order_comments (production_order_id, author_union_id, author_name, body, comment_type, approval_action)
       VALUES ($1, $2, $3, $4, 'general', 'void')`,
      [row.id, actor.unionId, actor.name?.trim() || actor.unionId, cleanReason],
    )
  }
  await client.query(
    `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
     VALUES ($1, $2, 'production_order.void', 'production_order', $3, $4, $5, 'web')`,
    [actor.userId, actor.actingAsRole ?? null, row.id,
      { status: row.workflow_status, voidStatus: row.void_status, pauseStatus: row.pause_status ?? null, handler_union_id: isUnassigned ? draftHandler : row.handler_union_id },
      { ...result, ...(cleanReason ? { reason: cleanReason } : {}) }],
  )
  const fields = productionUpdateFields({ voidStatus: '作废' })
  if (draftHandler) fields.跟单员 = []
  await enqueueProductionUpdate(client, row.id, row.feishu_record_id, fields)
  return result
}
