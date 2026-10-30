import type { PoolClient } from 'pg'
import { isProductionOrderType, isProductionUrgency } from '../../shared/production-order-workflow.js'
import { productionUpdateFields } from './production-order-fields.js'
import { resolveBossUnionId } from './production-order-updates.js'
import { updateProductionAssignmentWorkflow } from './production-assignment-workflow.js'

export async function assignProductionHandler(
  client: Pick<PoolClient, 'query'>,
  orderId: string,
  payload: Record<string, unknown>,
  input: { handlerId?: string | null; orderType?: string; urgency?: string; orderQuantity?: number | null; needsCadConfirmation?: boolean; needsMold?: boolean },
  assignmentOnly: boolean,
  actorUnionId?: string,
) {
  const clearing = assignmentOnly && input.handlerId === null
  if (!input.handlerId && !clearing) throw Object.assign(new Error('production_order_handler_invalid'), { statusCode: 400 })
  const handler = clearing ? { rows: [] } : await client.query<{ name: string }>(
    `SELECT u.name FROM users u
      WHERE u.feishu_union_id = $1 AND u.is_active = true AND u.feishu_union_id NOT LIKE 'ou_%' AND (
        EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
                 WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'order_follower')
        OR (u.feishu_union_id = $2 AND EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
                 WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'super_admin'))
      ) LIMIT 1`, [input.handlerId, actorUnionId ?? null],
  )
  if (!clearing && !handler.rows[0]) throw Object.assign(new Error('production_order_handler_invalid'), { statusCode: 400 })
  const column: Record<string, unknown> = { handler_union_id: input.handlerId }
  payload.handlerId = input.handlerId
  if (!assignmentOnly) {
    if (!input.orderType || !isProductionOrderType(input.orderType)) throw Object.assign(new Error('production_order_type_invalid'), { statusCode: 400 })
    if (input.urgency && !isProductionUrgency(input.urgency)) throw Object.assign(new Error('production_order_urgency_invalid'), { statusCode: 400 })
    updateProductionAssignmentWorkflow(payload, input)
    column.order_type = input.orderType
    payload.orderType = [input.orderType]
    payload.urgency = input.urgency || payload.urgency
    if (input.orderQuantity != null) payload.orderQuantity = input.orderQuantity
  }
  const bossUnionId = await resolveBossUnionId(client)
  const patch = productionUpdateFields({
    ...(!assignmentOnly ? { orderType: input.orderType, orderQuantity: input.orderQuantity ?? null, urgency: typeof payload.urgency === 'string' ? payload.urgency : null, bossUnionId } : {}),
    handlerUnionId: input.handlerId,
  })
  if (clearing) patch.跟单员 = []
  // Keep local quote/labor/contract snapshots consistent with both assignment and clearing.
  const fields = JSON.stringify({ 跟单员: clearing ? [] : [{ id: input.handlerId, id_type: 'union_id', name: handler.rows[0]?.name || input.handlerId }] })
  await client.query(
    `UPDATE production_quotes SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}',
       COALESCE(payload->'fields', '{}'::jsonb) || $2::jsonb, true)
      WHERE production_order_id = $1 AND feishu_record_id IS NULL AND deleted_at IS NULL`, [orderId, fields],
  )
  await client.query(
    `UPDATE labor_fee_confirmations l SET snapshot = jsonb_set(COALESCE(l.snapshot, '{}'::jsonb), '{fields}',
       COALESCE(l.snapshot->'fields', '{}'::jsonb) || $2::jsonb, true)
       FROM production_quotes pq WHERE pq.id = l.production_quote_id AND pq.production_order_id = $1
         AND pq.feishu_record_id IS NULL AND pq.deleted_at IS NULL AND l.deleted_at IS NULL`, [orderId, fields],
  )
  await client.query(
    `UPDATE supplier_contracts c SET payload = jsonb_set(COALESCE(c.payload, '{}'::jsonb), '{fields}',
       COALESCE(c.payload->'fields', '{}'::jsonb) || $2::jsonb, true)
       FROM production_quotes pq WHERE pq.id = c.production_quote_id AND pq.production_order_id = $1
         AND pq.feishu_record_id IS NULL AND pq.deleted_at IS NULL AND c.deleted_at IS NULL`, [orderId, fields],
  )
  return { column, patch }
}
