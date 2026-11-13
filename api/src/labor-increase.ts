import crypto from 'node:crypto'
import type { Pool } from 'pg'
import { laborActionAllowed } from '../../shared/labor-actions.js'
import { enqueueJob } from './job-enqueue.js'
import { payloadFields } from './new-quote-fields.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { lockProductionLaborOrder } from './production-labor-entry.js'
import { increaseProductionFallback, laborIncreaseSyncsToFeishu } from './labor-increase-source.js'

const INCREASE_LABOR_TYPE = '涨价工费'
const INCREASE_LABOR_STATUS = '报价处理'
const INCREASE_CONTRACT_STATUS = '未下发'

type LaborSession = {
  userId: string | null
  unionId?: string
  name?: string
  actingAsRole?: string | null
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}

export function increaseQuotePayload(sourcePayload: unknown) {
  const payload = asRecord(sourcePayload)
  const source = asRecord(payload.source)
  const fields: Record<string, unknown> = {
    ...payloadFields(payload),
    工费类型: INCREASE_LABOR_TYPE,
    确认工费状态: INCREASE_LABOR_STATUS,
    合同状态: INCREASE_CONTRACT_STATUS,
  }
  delete source.record_id
  delete fields.生产单记录ID
  delete fields.关联生产单
  return { ...payload, source, fields }
}

function copyIncreaseProductionPayload(sourcePayload: unknown, supplierName: string) {
  const payload = asRecord(sourcePayload)
  return {
    ...payload,
    supplier: (typeof payload.supplier === 'string' && payload.supplier.trim()) || supplierName,
    origin: 'price_increase',
  }
}

export async function enqueueIncreaseLaborNewQuoteAfterProductionSync(pool: Pool, orderId: string, productionRecordId: string) {
  await pool.query(
    `UPDATE production_quotes
        SET production_record_id = $2
      WHERE production_order_id = $1 AND deleted_at IS NULL
        AND source_production_quote_id IS NOT NULL
        AND COALESCE(payload #>> '{source,increase_sync_target}', 'feishu') = 'feishu'`,
    [orderId, productionRecordId],
  )
  const pending = await pool.query<{ id: string; labor_id: string }>(
    `SELECT pq.id, l.id AS labor_id
       FROM production_quotes pq
       JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
      WHERE pq.production_order_id = $1 AND pq.deleted_at IS NULL AND pq.feishu_record_id IS NULL
        AND pq.source_production_quote_id IS NOT NULL
        AND COALESCE(pq.payload #>> '{source,increase_sync_target}', 'feishu') = 'feishu'`,
    [orderId],
  )
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const row of pending.rows) {
      const outbox = await client.query(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ('feishu.new_quote.create', 'labor_fee_confirmation', $1, $2, $3)
         RETURNING id`,
        [row.labor_id, { laborId: row.labor_id, productionQuoteId: row.id }, `feishu.new_quote.create:${row.labor_id}`],
      )
      await enqueueJob(client, 'feishu.new_quote.create', {
        laborId: row.labor_id,
        productionQuoteId: row.id,
        outboxId: (outbox as { rows: Array<{ id: string }> }).rows[0]?.id,
      })
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function increaseLaborFee(pool: Pool, row: LaborQueryRow, session: LaborSession | null, roles: Iterable<string>) {
  if (!session?.userId) throw new Error('invalid_labor_action')
  const quoteId = crypto.randomUUID()
  const laborId = crypto.randomUUID()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await lockProductionLaborOrder(client, row.production_quote_id)
    const source = await client.query(
      `SELECT id, source_base_token, source_table_id, feishu_record_id, production_record_id, production_order_id,
              primary_quoter_union_id, backup_quoter_union_id, effective_quoter_union_id,
              purchaser_union_id, supplier_name, final_amount, payload, labor_status, labor_type, contract_status
         FROM production_quotes
        WHERE id = $1 AND deleted_at IS NULL
        FOR UPDATE`,
      [row.production_quote_id],
    )
    const quote = source.rows[0]
    if (!quote) throw new Error('labor_not_found')
    if (quote.labor_status !== '审核通过') throw new Error('invalid_labor_action')
    if (!laborActionAllowed(roles, 'increase_labor', quote.labor_status, {
      actorUnionId: session.unionId, assignedQuoterUnionId: quote.effective_quoter_union_id,
    })) throw new Error('labor_action_forbidden')
    const syncToFeishu = laborIncreaseSyncsToFeishu(quote)
    const syncStatus = syncToFeishu ? 'pending' : 'synced'
    const labor = await client.query(
      `SELECT owner_id, final_amount, final_price, final_plate_fee, snapshot, quote_id
         FROM labor_fee_confirmations
        WHERE id = $1 AND production_quote_id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [row.id, quote.id],
    )
    const sourceLabor = labor.rows[0]
    if (!sourceLabor) throw new Error('labor_not_found')
    const sourceOrder = await client.query<{
      id: string
      quote_id: string | null
      quote_version: string | number | null
      handler_union_id: string | null
      payload: unknown
      salesperson_union_id: string | null
      sku: string | null
      order_type: string | null
    }>(
      `SELECT id, quote_id, quote_version, handler_union_id, payload, salesperson_union_id, sku, order_type
         FROM production_orders
        WHERE deleted_at IS NULL
          AND (id = $1::uuid OR ($1::uuid IS NULL AND NULLIF(BTRIM($2::text), '') IS NOT NULL AND feishu_record_id = $2))
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [quote.production_order_id ?? null, quote.production_record_id],
    )
    const sourcePo = sourceOrder.rows[0]
    if (quote.production_order_id && !sourcePo) throw new Error('production_order_not_found')
    const productionOrderId = crypto.randomUUID()
    const supplierName = quote.supplier_name ?? ''
    const fallback = increaseProductionFallback(quote.payload, supplierName)
    const copiedPayload = {
      ...copyIncreaseProductionPayload(sourcePo?.payload ?? fallback, supplierName),
      increaseSyncTarget: syncToFeishu ? 'feishu' : 'local',
    }
    await client.query(
      `INSERT INTO production_orders (
          id, quote_id, quote_version, created_by, handler_union_id, payload, create_method,
          salesperson_union_id, sku, order_type, cad_result, cad_confirmed_at, source_production_order_id, sync_status, workflow_status
        ) VALUES ($1, $2, $3, $4, $5, $6, 'price_increase', $7, $8, $9, '可生产', now(), $10, $11, '工费确认中')`,
      [
        productionOrderId,
        sourcePo?.quote_id ?? null,
        sourcePo?.quote_version ?? null,
        session.userId,
        sourcePo ? sourcePo.handler_union_id : fallback.handlerId,
        copiedPayload,
        sourcePo ? sourcePo.salesperson_union_id : fallback.salespersonUnionId,
        sourcePo ? sourcePo.sku : fallback.sku,
        sourcePo ? sourcePo.order_type : fallback.orderType,
        sourcePo?.id ?? null,
        syncStatus,
      ],
    )
    const nextPayload = increaseQuotePayload(quote.payload)
    nextPayload.source.increase_sync_target = syncToFeishu ? 'feishu' : 'local'
    if (nextPayload.source.origin === 'local_production_order') nextPayload.source.production_order_id = productionOrderId
    await client.query(
      `INSERT INTO production_quotes
        (id, source_base_token, source_table_id, feishu_record_id, production_record_id,
         status, labor_type, labor_status, contract_status, primary_quoter_union_id,
         backup_quoter_union_id, effective_quoter_union_id, purchaser_union_id,
         supplier_name, final_amount, payload, source_revision, sync_status,
         source_production_quote_id, production_order_id)
       VALUES ($1, $2, $3, NULL, NULL, $4, $5, $4, $6, $7, $8, $9, $10, $11, $12, $13, NULL, $16, $14, $15)`,
      [
        quoteId,
        quote.source_base_token,
        quote.source_table_id,
        INCREASE_LABOR_STATUS,
        INCREASE_LABOR_TYPE,
        INCREASE_CONTRACT_STATUS,
        quote.primary_quoter_union_id,
        quote.backup_quoter_union_id,
        quote.effective_quoter_union_id,
        quote.purchaser_union_id,
        supplierName,
        sourceLabor.final_amount,
        nextPayload,
        quote.id,
        productionOrderId,
        syncStatus,
      ],
    )
    await client.query(
      `INSERT INTO labor_fee_confirmations
        (id, production_quote_id, status, owner_id, final_amount, snapshot, sync_status, final_price, final_plate_fee, quote_id)
       VALUES ($1, $2, $3, $4, $5, $6, $9, $7, $8, $10)`,
      [
        laborId,
        quoteId,
        INCREASE_LABOR_STATUS,
        sourceLabor.owner_id,
        sourceLabor.final_amount,
        JSON.stringify({ fields: nextPayload.fields }),
        sourceLabor.final_price,
        sourceLabor.final_plate_fee,
        syncStatus,
        sourceLabor.quote_id ?? null,
      ],
    )
    await client.query(
      `INSERT INTO labor_detail_sets (labor_fee_confirmation_id, version, rows, updated_by)
       SELECT $1, version, rows, $2
         FROM labor_detail_sets
        WHERE labor_fee_confirmation_id = $3`,
      [laborId, session.userId, row.id],
    )
    const contract = await client.query(
      `SELECT owner_id FROM supplier_contracts WHERE production_quote_id = $1 AND deleted_at IS NULL LIMIT 1`,
      [quote.id],
    )
    await client.query(
      `INSERT INTO supplier_contracts (production_quote_id, status, supplier_name, owner_id, final_amount, payload, sync_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        quoteId,
        INCREASE_CONTRACT_STATUS,
        supplierName,
        contract.rows[0]?.owner_id ?? null,
        sourceLabor.final_amount,
        JSON.stringify({ fields: nextPayload.fields }),
        syncStatus,
      ],
    )
    const afterValue = {
      status: INCREASE_LABOR_STATUS,
      laborType: INCREASE_LABOR_TYPE,
      contractStatus: INCREASE_CONTRACT_STATUS,
      sourceLaborId: row.id,
      sourceProductionQuoteId: quote.id,
      productionOrderId,
    }
    await client.query(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, $2, 'labor.increase_labor', 'labor_fee_confirmation', $3, $4, $5, 'web')`,
      [
        session.userId,
        session.actingAsRole ?? null,
        laborId,
        { status: quote.labor_status, laborType: quote.labor_type, contractStatus: quote.contract_status },
        afterValue,
      ],
    )
    if (syncToFeishu) {
      const outbox = await client.query(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ('feishu.production_order.create', 'production_order', $1, $2, $3)
         RETURNING id`,
        [
          productionOrderId,
          { orderId: productionOrderId, laborId, productionQuoteId: quoteId },
          `feishu.production_order.create:${productionOrderId}`,
        ],
      )
      await enqueueJob(client, 'feishu.production_order.create', {
        orderId: productionOrderId,
        laborId,
        productionQuoteId: quoteId,
        outboxId: outbox.rows[0]?.id,
      })
    }
    await client.query('COMMIT')
    return {
      status: INCREASE_LABOR_STATUS,
      laborType: INCREASE_LABOR_TYPE,
      contractStatus: INCREASE_CONTRACT_STATUS,
      laborId,
      productionQuoteId: quoteId,
      productionOrderId,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
