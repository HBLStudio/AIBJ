import type { AppConfig } from '../../shared/config.js'

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown> }

// Formula recalculation does not reliably emit new-quote record events.
export const SUPPLIER_FORMULA_REFRESH_DELAYS = [120_000, 600_000] as const

export async function enqueueSupplierRosterQuoteRefresh(
  client: Queryable,
  config: AppConfig,
  input: { recordId: string; revision: number; supplierNames: string[] },
) {
  const baseToken = config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
  const tableId = config.FEISHU_NEW_QUOTE_TABLE_ID
  const names = [...new Set(input.supplierNames.map((name) => name.trim()).filter(Boolean))]
  if (!baseToken || !tableId || !names.length) return
  for (const delay of SUPPLIER_FORMULA_REFRESH_DELAYS) {
    await client.query(
      `INSERT INTO jobs (job_type, payload, idempotency_key, available_at)
       SELECT 'feishu.new_quote.sync',
              jsonb_build_object('tableId', $2::text, 'recordId', pq.feishu_record_id,
                'action', 'changed', 'reason', 'supplier_roster_changed'),
              $4::text || ':' || pq.feishu_record_id,
              now() + $5::int * interval '1 millisecond'
         FROM production_quotes pq
        WHERE pq.source_base_token = $1 AND pq.source_table_id = $2
          AND pq.deleted_at IS NULL AND BTRIM(pq.supplier_name) = ANY($3::text[])
          AND NULLIF(BTRIM(pq.feishu_record_id), '') IS NOT NULL
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [baseToken, tableId, names,
        `supplier-roster:${baseToken}:${tableId}:${input.recordId}:${input.revision}:${delay}`, delay],
    )
  }
}
