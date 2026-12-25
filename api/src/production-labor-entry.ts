import type { PoolClient } from 'pg'
import { findValidSupplierRoster } from './purchaser-users.js'

type Client = Pick<PoolClient, 'query'>

export type ProductionLaborSupplierSync = {
  supplierName: string
  purchaserUnionId: string | null
  purchaserName: string | null
  purchaserPeople: Array<{ id: string; id_type: 'union_id'; name: string }>
}

export async function lockProductionOrdersByQuoteIds(client: Client, quoteIds: string[]) {
  const ids = [...new Set(quoteIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) return [] as Array<{ id: string; pause_status?: string | null }>
  const orders = await client.query<{ id: string }>(
    `SELECT DISTINCT po.id::text AS id
       FROM production_orders po
       JOIN production_quotes pq
         ON (pq.production_order_id = po.id
           OR (pq.production_order_id IS NULL AND po.feishu_record_id IS NOT NULL AND pq.production_record_id = po.feishu_record_id))
      WHERE pq.id = ANY($1::uuid[]) AND pq.deleted_at IS NULL AND po.deleted_at IS NULL
      ORDER BY po.id::text`,
    [ids],
  )
  for (const order of orders.rows) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [order.id])
  }
  const locked: Array<{ id: string; pause_status?: string | null }> = []
  for (const order of orders.rows) {
    const res = await client.query<{ id: string; pause_status?: string | null }>('SELECT id, pause_status FROM production_orders WHERE id = $1 FOR UPDATE', [order.id])
    if (res.rows[0]) locked.push(res.rows[0])
  }
  return locked
}

export async function lockProductionLaborOrder(client: Client, quoteId: string) {
  return lockProductionOrdersByQuoteIds(client, [quoteId])
}

export function assertLockedProductionOrdersNotPaused(locked: Array<{ pause_status?: string | null }>) {
  if (locked.some((row) => ['待确认暂停', '已暂停', '待确认启用'].includes(String(row.pause_status ?? '')))) {
    throw Object.assign(new Error('production_order_paused'), { statusCode: 409 })
  }
}

export async function syncProductionLaborSupplier(client: Client, quoteId: string, fields: Record<string, unknown>): Promise<ProductionLaborSupplierSync | null> {
  if (typeof fields.修改供应商 !== 'string') return null
  const name = fields.修改供应商.trim()
  const order = await client.query<{ id: string; workflow_entry: string | null }>(
    `SELECT po.id, po.payload->>'workflowEntry' AS workflow_entry
       FROM production_orders po JOIN production_quotes pq ON pq.production_order_id = po.id
      WHERE pq.id = $1 AND pq.deleted_at IS NULL AND po.deleted_at IS NULL
      ORDER BY po.updated_at DESC, po.id DESC
      LIMIT 1`, [quoteId],
  )
  if (order.rows[0] && order.rows[0].workflow_entry !== 'labor') return null
  const supplier = name ? await findValidSupplierRoster(client, name) : null
  if (name && !supplier) throw new Error('production_order_supplier_invalid')
  if (supplier && !supplier.purchaserUnionId) throw new Error('production_order_purchaser_missing')
  const purchaserUnionId = supplier?.purchaserUnionId ?? null
  const purchaserName = supplier?.purchaserName ?? null
  const people = supplier && purchaserUnionId
    ? [{ id: purchaserUnionId, id_type: 'union_id' as const, name: supplier.purchaserName }]
    : []
  const updates = JSON.stringify({ 供应商: name, 修改供应商: name, 采购员: people })
  await client.query(
    `UPDATE production_quotes SET supplier_name = $2, purchaser_union_id = $3,
       payload = jsonb_set(payload, '{fields}', COALESCE(payload->'fields', '{}'::jsonb) || $4::jsonb, true) WHERE id = $1`,
    [quoteId, name, purchaserUnionId, updates],
  )
  if (order.rows[0]) {
    await client.query(
      `UPDATE production_orders SET payload = payload || $2::jsonb WHERE id = $1`,
      [order.rows[0].id, JSON.stringify({ supplier: name, purchaserUnionId, purchaserName })],
    )
  }
  await client.query(
    `UPDATE labor_fee_confirmations SET snapshot = jsonb_set(COALESCE(snapshot, '{}'::jsonb), '{fields}',
       COALESCE(snapshot->'fields', '{}'::jsonb) || $2::jsonb, true) WHERE production_quote_id = $1 AND deleted_at IS NULL`,
    [quoteId, updates],
  )
  await client.query(
    `UPDATE supplier_contracts SET supplier_name = $2,
       owner_id = (SELECT id FROM users WHERE feishu_union_id = $3 AND is_active = true LIMIT 1),
       payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}', COALESCE(payload->'fields', '{}'::jsonb) || $4::jsonb, true)
     WHERE production_quote_id = $1 AND deleted_at IS NULL`,
    [quoteId, name, purchaserUnionId, updates],
  )
  return { supplierName: name, purchaserUnionId, purchaserName, purchaserPeople: people }
}

export async function assertProductionLaborReady(client: Client, quoteId: string, requireSupplier: boolean) {
  const result = await client.query<{ handler_union_id: string | null; supplier: string | null; purchaser: string | null }>(
    `SELECT po.handler_union_id, pq.supplier_name AS supplier, pq.purchaser_union_id AS purchaser
       FROM production_orders po JOIN production_quotes pq ON pq.production_order_id = po.id
      WHERE pq.id = $1 AND pq.deleted_at IS NULL AND po.deleted_at IS NULL
        AND po.payload->>'workflowEntry' = 'labor'`, [quoteId],
  )
  const order = result.rows[0]
  if (!order) return
  if (!order.handler_union_id?.trim()) throw new Error('production_order_labor_handler_required')
  if (requireSupplier && !order.supplier?.trim()) throw new Error('production_order_labor_supplier_required')
  if (requireSupplier && !order.purchaser?.trim()) throw new Error('production_order_purchaser_missing')
}
