import type { PoolClient } from 'pg'

// Caller owns the approval transaction and has locked the production order,
// production quote, labor and all contract history before checking permission.
export async function ensureApprovedLaborContract(
  client: Pick<PoolClient, 'query'>,
  laborId: string,
  productionQuoteId: string,
) {
  const source = await client.query<{
    production_quote_id: string
    contract_status: string | null
    supplier_name: string | null
    purchaser_union_id: string | null
    final_amount: string | number | null
    payload: Record<string, unknown> | null
    sync_status: string
    has_contract: boolean
  }>(
    `SELECT pq.id AS production_quote_id, pq.contract_status, pq.supplier_name,
            pq.purchaser_union_id, pq.payload, pq.sync_status, l.final_amount,
            EXISTS (SELECT 1 FROM supplier_contracts c
                     WHERE c.production_quote_id = pq.id) AS has_contract
       FROM production_quotes pq
       JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
      WHERE l.id = $1 AND pq.id = $2
        AND pq.deleted_at IS NULL AND l.deleted_at IS NULL
        AND pq.labor_status = '审核通过' AND l.status = '审核通过'`,
    [laborId, productionQuoteId],
  )
  const current = source.rows[0]
  if (!current) throw new Error('invalid_labor_action')
  if (current.has_contract) return null
  const deletion = current.payload?.contractWorkspaceDeletion
  if (deletion !== null && typeof deletion === 'object' && !Array.isArray(deletion)) return null
  // Copy only the saved total. A final price is not a missing-total fallback.
  // Leave issue timestamps at their database defaults; approval is not issue.
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO supplier_contracts
       (production_quote_id, status, supplier_name, owner_id, final_amount, payload, sync_status)
     VALUES ($1, $2, $3,
       (SELECT id FROM users WHERE feishu_union_id = $4 AND is_active = true LIMIT 1),
       $5, $6::jsonb, $7)
     ON CONFLICT (production_quote_id) WHERE production_quote_id IS NOT NULL AND deleted_at IS NULL DO NOTHING
     RETURNING id`,
    [current.production_quote_id, current.contract_status?.trim() || '未下发', current.supplier_name ?? '',
      current.purchaser_union_id, current.final_amount, JSON.stringify(current.payload), current.sync_status],
  )
  return inserted.rows[0]?.id ?? null
}
