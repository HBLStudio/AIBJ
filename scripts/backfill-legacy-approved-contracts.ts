import 'dotenv/config'
import pg from 'pg'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')

const apply = process.argv.slice(2).includes('--apply')
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2, connectionTimeoutMillis: 5000 })

try {
  const preview = await pool.query<{ contract_status: string; total: number; without_purchaser: number }>(`
    SELECT CASE WHEN pq.payload->'fields'->>'供应商合同状态' IN ('未下发', '已下发', '已变更', '已撤回')
                THEN pq.payload->'fields'->>'供应商合同状态' ELSE '未下发' END AS contract_status,
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE NULLIF(BTRIM(pq.purchaser_union_id), '') IS NULL)::int AS without_purchaser
      FROM production_quotes pq
      JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
      LEFT JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
     WHERE pq.deleted_at IS NULL
       AND pq.source_base_token LIKE 'legacy-labor-import:%'
       AND pq.labor_status = '审核通过'
       AND c.id IS NULL
     GROUP BY 1 ORDER BY 1`)
  const candidates = preview.rows.reduce((sum, row) => sum + Number(row.total), 0)
  console.info(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', candidates, byContractStatus: preview.rows }, null, 2))
  if (!apply || !candidates) {
    if (!apply) console.info('dry-run only; pass --apply to create local contract rows. No Feishu writes or notifications are performed.')
    process.exitCode = 0
  } else {
    const client = await pool.connect()
    try {
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE')
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('legacy-approved-contract-backfill', 0))")
      const result = await client.query<{ id: string; production_quote_id: string; contract_status: string }>(`
        WITH candidates AS MATERIALIZED (
          SELECT pq.id AS production_quote_id, l.id AS labor_id, l.legacy_labor_id,
                 pq.supplier_name, l.final_amount,
                 CASE WHEN pq.payload->'fields'->>'供应商合同状态' IN ('未下发', '已下发', '已变更', '已撤回')
                      THEN pq.payload->'fields'->>'供应商合同状态' ELSE '未下发' END AS contract_status,
                 pq.payload AS contract_payload
            FROM production_quotes pq
            JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
            LEFT JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
           WHERE pq.deleted_at IS NULL
             AND pq.source_base_token LIKE 'legacy-labor-import:%'
             AND pq.labor_status = '审核通过'
             AND c.id IS NULL
           FOR UPDATE OF pq, l
        ), updated_quotes AS (
          UPDATE production_quotes pq
             SET contract_status = candidates.contract_status
            FROM candidates
           WHERE pq.id = candidates.production_quote_id
          RETURNING pq.id
        ), inserted_contracts AS (
          INSERT INTO supplier_contracts
            (production_quote_id, status, supplier_name, final_amount, payload, sync_status)
          SELECT candidates.production_quote_id, candidates.contract_status,
                 COALESCE(candidates.supplier_name, ''), candidates.final_amount,
                 candidates.contract_payload, 'synced'
            FROM candidates
            JOIN updated_quotes ON updated_quotes.id = candidates.production_quote_id
          ON CONFLICT (production_quote_id) WHERE production_quote_id IS NOT NULL AND deleted_at IS NULL DO NOTHING
          RETURNING id, production_quote_id, status AS contract_status
        ), audited AS (
          INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source)
          SELECT 'contract.legacy_backfill', 'supplier_contract', inserted_contracts.id,
                 jsonb_build_object('source', 'legacy_labor_import'),
                 jsonb_build_object('productionQuoteId', inserted_contracts.production_quote_id,
                                    'contractStatus', inserted_contracts.contract_status,
                                    'historical', true),
                 'ops'
            FROM inserted_contracts
          RETURNING entity_id
        )
        SELECT inserted_contracts.id, inserted_contracts.production_quote_id, inserted_contracts.contract_status
          FROM inserted_contracts JOIN audited ON audited.entity_id = inserted_contracts.id`)
      const verify = await client.query<{ missing: number; status_mismatches: number }>(`
        SELECT COUNT(*) FILTER (WHERE c.id IS NULL)::int AS missing,
               COUNT(*) FILTER (WHERE pq.contract_status IS DISTINCT FROM c.status)::int AS status_mismatches
          FROM production_quotes pq
          JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
          LEFT JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
         WHERE pq.deleted_at IS NULL
           AND pq.source_base_token LIKE 'legacy-labor-import:%'
           AND pq.labor_status = '审核通过'`)
      const checked = verify.rows[0]
      if (checked?.missing || checked?.status_mismatches) throw new Error('legacy_contract_backfill_verification_failed')
      await client.query('COMMIT')
      console.info(JSON.stringify({ ok: true, created: result.rowCount, missing: checked.missing, statusMismatches: checked.status_mismatches, feishuWrites: 0, notifications: 0 }, null, 2))
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }
} finally {
  await pool.end()
}
