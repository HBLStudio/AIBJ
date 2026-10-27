import type { PoolClient } from 'pg'
import { isProductionOrderType, isProductionUrgency } from '../../shared/production-order-workflow.js'
import { productionUpdateFields } from './production-order-fields.js'
import { resolveBossUnionId } from './production-order-updates.js'

export async function assignProductionHandler(
  client: Pick<PoolClient, 'query'>,
  orderId: string,
  payload: Record<string, unknown>,
  input: { handlerId?: string; orderType?: string; urgency?: string; orderQuantity?: number | null; needsCadConfirmation?: boolean; needsMold?: boolean },
  assignmentOnly: boolean,
) {
  if (!input.handlerId) throw Object.assign(new Error('production_order_handler_invalid'), { statusCode: 400 })
  const handler = await client.query<{ name: string }>(
    `SELECT 1 FROM users u JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'order_follower'
      WHERE u.feishu_union_id = $1 AND u.is_active = true LIMIT 1`, [input.handlerId],
  )
  if (!handler.rows[0]) throw Object.assign(new Error('production_order_handler_invalid'), { statusCode: 400 })
  const column: Record<string, unknown> = { handler_union_id: input.handlerId }
  payload.handlerId = input.handlerId
  if (!assignmentOnly) {
    if (!input.orderType || !isProductionOrderType(input.orderType)) throw Object.assign(new Error('production_order_type_invalid'), { statusCode: 400 })
    if (input.urgency && !isProductionUrgency(input.urgency)) throw Object.assign(new Error('production_order_urgency_invalid'), { statusCode: 400 })
    if (payload.workflowChoicesDeferred === true) {
      if (typeof input.needsCadConfirmation !== 'boolean') throw Object.assign(new Error('production_order_needs_cad_confirmation_required'), { statusCode: 400 })
      if (input.orderType === '大货' && typeof input.needsMold !== 'boolean') throw Object.assign(new Error('production_order_needs_mold_required'), { statusCode: 400 })
      payload.needsCadConfirmation = input.needsCadConfirmation
      payload.needsMold = input.orderType === '大货' ? input.needsMold : false
      delete payload.workflowChoicesDeferred
    }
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
  // Keep the existing local labor/contract chain linked to the actual follower.
  const fields = JSON.stringify({ 跟单员: [{ id: input.handlerId, id_type: 'union_id', name: handler.rows[0].name || input.handlerId }] })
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
