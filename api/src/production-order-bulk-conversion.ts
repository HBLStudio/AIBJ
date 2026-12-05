import crypto from 'node:crypto'
import type { PoolClient } from 'pg'
import { payloadRecord, type Actor, type OrderRow } from './production-order-action-context.js'
import { SKIP_LABOR_CONFIRMATION_KEY } from './production-order-skip-labor.js'
import { enqueueJob } from './job-enqueue.js'

export async function createProductionBulkCopy(
  client: PoolClient,
  row: OrderRow,
  payload: Record<string, unknown>,
  session: Actor,
  input: { orderQuantity?: number | null; needsMold?: boolean; needsProductImages?: boolean },
  now: Date,
) {
  if (!Number.isSafeInteger(input.orderQuantity) || Number(input.orderQuantity) <= 0) {
    throw Object.assign(new Error('production_order_bulk_quantity_invalid'), { statusCode: 400 })
  }
  if (typeof input.needsMold !== 'boolean') {
    throw Object.assign(new Error('production_order_needs_mold_required'), { statusCode: 400 })
  }
  if (typeof input.needsProductImages !== 'boolean') {
    throw Object.assign(new Error('production_order_needs_product_images_required'), { statusCode: 400 })
  }
  const syncBulkToFeishu = Boolean(row.feishu_record_id)
  const bulkPayload: Record<string, unknown> = {
    ...payload,
    origin: syncBulkToFeishu ? 'sample_to_bulk' : payload.origin,
    productionFlow: syncBulkToFeishu ? 'feishu' : 'local',
    orderType: ['大货'],
    orderQuantity: input.orderQuantity,
    needsMold: input.needsMold,
    needsProductImages: input.needsProductImages,
  }
  for (const key of [
    'supplier', 'quoterUnionId', 'workflowEntry', 'purchaserUnionId', 'purchaserName',
    SKIP_LABOR_CONFIRMATION_KEY, 'sampleImages', 'samplePhotosSubmittedAt',
    'needsCadConfirmation', 'moldImages', 'moldPhotosSubmittedAt', 'moldConfirmedAt',
  ]) delete bulkPayload[key]
  // The new bulk order starts a fresh media round; keep the original and its history.
  if (payload.fields && typeof payload.fields === 'object' && !Array.isArray(payload.fields)) {
    bulkPayload.fields = { ...payloadRecord(payload.fields), 模具影像: [], 样品实物图: [] }
  }
  const copiedOrderId = crypto.randomUUID()
  await client.query(
    `INSERT INTO production_orders
       (id, quote_id, quote_version, created_by, handler_union_id, payload, create_method,
        salesperson_union_id, sku, order_type, cad_result, cad_confirmed_at,
        source_production_order_id, sync_status, workflow_status)
     VALUES ($1, $2, $3, $4, $5, $6, 'sample_to_bulk', $7, $8, '大货', '可生产', $9, $10, $11, '待确认供应商')`,
    [copiedOrderId, row.quote_id, row.quote_version, row.created_by, row.handler_union_id, bulkPayload,
      row.salesperson_union_id, typeof payload.sku === 'string' ? payload.sku : null, now, row.id,
      syncBulkToFeishu ? 'pending' : 'synced'],
  )
  await client.query(
    `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
     VALUES ($1, $2, $3, 'production_order.create', 'production_order', $4, '{}'::jsonb, $5, 'web')`,
    [crypto.randomUUID(), session.userId, session.actingAsRole ?? null, copiedOrderId,
      { sourceProductionOrderId: row.id, createMethod: 'sample_to_bulk', orderQuantity: input.orderQuantity, needsMold: input.needsMold, needsProductImages: input.needsProductImages }],
  )
  if (syncBulkToFeishu) {
    const outbox = await client.query<{ id: string }>(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
       VALUES ('feishu.production_order.create', 'production_order', $1, $2, $3) RETURNING id`,
      [copiedOrderId, { orderId: copiedOrderId, quoteId: row.quote_id }, `feishu.production_order.create:${copiedOrderId}`],
    )
    await enqueueJob(client, 'feishu.production_order.create', { orderId: copiedOrderId, outboxId: outbox.rows[0]?.id })
  }
  return copiedOrderId
}
