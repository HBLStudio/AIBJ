import type { Pool } from 'pg'
import { progressOpenSql, progressQuoteJoinSql } from './production-progress-query.js'
import { exclusiveOrderType } from '../../shared/production-order-workflow.js'

export type ProgressHistoryEvent = { at: string; kind: 'production' | 'contract'; before: Record<string, unknown>; after: Record<string, unknown> }
const product = (status: unknown) => status === '待提交样品图' || status === '待寄回样品'

/** Only positively evidenced transitions count; a current status is not a historical timestamp. */
export function reconstructProgressStart(events: ProgressHistoryEvent[]): string | null {
  let workflow: unknown, contract: unknown, type: unknown, needsMold: unknown, needsProductImages: unknown
  let inTarget = false
  let latestEntry: string | null = null
  for (const event of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (!Number.isFinite(Date.parse(event.at))) continue
    if (event.kind === 'contract') {
      contract = event.after.status
      if (contract === '已下发' && ['工费确认中', '待合同下单', '待确认供应商'].includes(String(workflow))) {
        if (type === '样品' || (type === '大货' && needsMold === false)) workflow = needsProductImages === false ? '待确认样品' : '待提交样品图'
      }
      const targetNow = product(workflow) && contract === '已下发'
      if (targetNow && !inTarget) latestEntry = event.at
      inTarget = targetNow
    } else {
      type = exclusiveOrderType(event.after.orderType) ?? exclusiveOrderType(event.before.orderType) ?? type
      needsMold = event.after.needsMold ?? event.before.needsMold ?? needsMold
      needsProductImages = event.after.needsProductImages ?? event.before.needsProductImages ?? needsProductImages
      const next = event.after.workflow_status ?? event.after.status
      const targetNow: boolean = next !== undefined
        ? product(next) && contract === '已下发'
        : inTarget
      if (next !== undefined && targetNow && !inTarget) latestEntry = event.at
      inTarget = targetNow
      workflow = next ?? workflow ?? event.before.workflow_status ?? event.before.status
    }
  }
  return latestEntry
}

/** Bounded batches, once per order. Missing evidence is persisted separately from a real start. */
export async function backfillProgressStarts(db: Pick<Pool, 'query'>, limit = 200) {
  const orders = await db.query<{ id: string; quote_id: string | null }>(`SELECT po.id, current_pq.id AS quote_id
    FROM production_orders po ${progressQuoteJoinSql}
    LEFT JOIN production_progress_starts ps ON ps.production_order_id = po.id
    WHERE ${progressOpenSql} AND (ps.production_order_id IS NULL OR NOT ps.history_checked) ORDER BY po.id LIMIT $1`, [limit])
  if (!orders.rows.length) return { checked: 0, missing: 0 }
  const ids = orders.rows.map(row => row.id)
  const quotes = orders.rows.flatMap(row => row.quote_id ? [row.quote_id] : [])
  const orderByQuote = new Map(orders.rows.flatMap(row => row.quote_id ? [[row.quote_id, row.id] as const] : []))
  const records = await db.query<{ id: string; kind: 'production' | 'contract'; at: Date; before: Record<string, unknown>; after: Record<string, unknown> }>(`
    SELECT a.entity_id AS id, 'production' AS kind, a.created_at AS at, a.before_value AS before, a.after_value AS after
      FROM audit_logs a WHERE a.entity_type = 'production_order' AND a.entity_id = ANY($1::uuid[])
        AND a.action LIKE 'production_order.%'
        AND pg_visible_in_snapshot(a.xmin::text::xid8, (SELECT visible_snapshot FROM production_progress_observation_epoch))
    UNION ALL
    SELECT c.production_quote_id, 'contract', a.created_at, a.before_value, a.after_value
      FROM supplier_contracts c JOIN audit_logs a ON a.entity_type = 'supplier_contract' AND a.entity_id = c.id
      WHERE c.production_quote_id = ANY($2::uuid[]) AND a.action = 'contract.export'
        AND pg_visible_in_snapshot(a.xmin::text::xid8, (SELECT visible_snapshot FROM production_progress_observation_epoch))
        AND a.before_value->>'status' IN ('未下发', '已变更') AND a.after_value->>'status' = '已下发'
    ORDER BY at`, [ids, quotes])
  const grouped = new Map<string, ProgressHistoryEvent[]>()
  for (const row of records.rows) {
    const key = row.kind === 'production' ? row.id : orderByQuote.get(row.id)
    if (!key) continue
    const list = grouped.get(key) ?? []
    list.push({ at: row.at.toISOString(), kind: row.kind, before: row.before ?? {}, after: row.after ?? {} })
    grouped.set(key, list)
  }
  let missing = 0
  const values = orders.rows.map(order => {
    const start = reconstructProgressStart(grouped.get(order.id) ?? [])
    if (!start) missing++
    return { id: order.id, start, source: start ? 'history' : 'missing' }
  })
  await db.query(`INSERT INTO production_progress_starts (production_order_id, started_at, source, history_checked)
      SELECT item.id, item.start, item.source, true FROM jsonb_to_recordset($1::jsonb) AS item(id uuid, start timestamptz, source text)
      ON CONFLICT (production_order_id) DO UPDATE
      SET started_at = COALESCE(EXCLUDED.started_at, production_progress_starts.started_at),
          source = CASE WHEN EXCLUDED.started_at IS NOT NULL THEN 'history' ELSE production_progress_starts.source END,
          history_checked = true, checked_at = clock_timestamp()`, [JSON.stringify(values)])
  return { checked: orders.rows.length, missing }
}
