import type { PoolClient } from 'pg'
import { payloadRecord, type Actor, type OrderRow } from './production-order-action-context.js'
import { productionUpdateFields } from './production-order-fields.js'
import { enqueueProductionUpdate } from './production-order-updates.js'

// The caller has locked the order and checked ownership, policy and workflow state.
export async function archiveDirectlyVoidedProductionOrder(client: PoolClient, row: OrderRow, actor: Actor): Promise<{ id: string; deleted: boolean; copiedOrderId?: string } & Record<string, unknown>> {
  const now = new Date()
  const result = { id: row.id, deleted: false, workflow_status: '已作废', void_status: '作废', void_confirmed_at: now }
  const payload = payloadRecord(row.payload)
  const draftHandler = row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null)
  // A draft assignee must not gain order access when the order leaves the assignment step.
  await client.query(
    `UPDATE production_orders SET void_status = $3, void_confirmed_at = $2, workflow_status = $4,
       handler_union_id = NULL, payload = (payload - 'handlerId') || $6::jsonb,
       sync_status = CASE WHEN $5 THEN 'pending' ELSE sync_status END
     WHERE id = $1 AND deleted_at IS NULL`,
    [row.id, now, result.void_status, result.workflow_status, Boolean(row.feishu_record_id),
      draftHandler ? { voidedAssignmentDraft: draftHandler } : {}],
  )
  await client.query(
    `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
     VALUES ($1, $2, 'production_order.void', 'production_order', $3, $4, $5, 'web')`,
    [actor.userId, actor.actingAsRole ?? null, row.id,
      { status: row.workflow_status, voidStatus: row.void_status, handler_union_id: draftHandler },
      result],
  )
  const fields = productionUpdateFields({ voidStatus: '作废' })
  if (draftHandler) fields.跟单员 = []
  await enqueueProductionUpdate(client, row.id, row.feishu_record_id, fields)
  return result
}
