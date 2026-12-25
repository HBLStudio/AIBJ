import type { PoolClient } from 'pg'
import { lockProductionLaborOrder } from './production-labor-entry.js'
import { laborListContractStatusSql, laborListStatusSql } from './contract-void-status.js'
import { applyLaborVisibility, contractProductionOrderJoin, type LaborQueryRow, type WorkspaceRole } from './labor-workspace-access.js'
import { canAccessTestRecord } from './test-record-scope.js'

// All detail writers take the same locks, including when no detail set exists.
export async function lockLaborDetailTarget(
  client: Pick<PoolClient, 'query'>,
  row: Pick<LaborQueryRow, 'id' | 'production_quote_id'>,
  roles: Set<WorkspaceRole>,
  unionId: string,
) {
  await lockProductionLaborOrder(client, row.production_quote_id)
  const conditions = ['pq.id = $1', 'l.id = $2', 'pq.deleted_at IS NULL', 'l.deleted_at IS NULL']
  const values: Array<string | number | string[]> = [row.production_quote_id, row.id]
  // Save eligibility alone does not enforce assignment.
  applyLaborVisibility(conditions, values, roles, unionId)
  const current = await client.query<{
    payload: unknown
    labor_status: string | null
    contract_status: string | null
    feishu_record_id: string | null
    production_order_id: string | null
    quoter_union_id: string | null
    purchaser_union_id: string | null
    supplier_name: string | null
    legacy_labor_id: string | null
  }>(
    `SELECT pq.payload, (${laborListStatusSql}) AS labor_status, (${laborListContractStatusSql}) AS contract_status, pq.feishu_record_id, pq.production_order_id::text AS production_order_id,
            pq.effective_quoter_union_id AS quoter_union_id, pq.purchaser_union_id, pq.supplier_name, l.legacy_labor_id
       FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
       ${contractProductionOrderJoin}
      WHERE ${conditions.join(' AND ')}
      FOR UPDATE OF pq, l`,
    values,
  )
  const target = current.rows[0]
  if (!target || !canAccessTestRecord(target, unionId)) throw new Error('labor_status_changed')
  // Detail writers authorize after this helper. Include the final detail lock
  // so no later wait can outlive that authorization decision.
  await client.query(
    'SELECT labor_fee_confirmation_id FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1 FOR UPDATE',
    [row.id],
  )
  return target
}
