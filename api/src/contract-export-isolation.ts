import type { Pool } from 'pg'
import { applyContractVisibility } from './contract-access.js'
import { CONTRACT_WORKSPACE_VISIBLE_SQL, hasContractWorkspaceAccess, type WorkspaceRole } from './labor-workspace-access.js'
import { canAccessTestRecord, purchaserTrainingBatchSql } from './test-record-scope.js'

export async function canDownloadContractArchive(pool: Pool, exportId: string, unionId: string, roles: Set<WorkspaceRole>) {
  if (!hasContractWorkspaceAccess(roles)) return false
  // Entering the contract workspace as a follower must never grant access to
  // the saved supplier files. A real purchaser or administrator keeps the
  // existing archive scope.
  if (roles.has('order_follower') && !roles.has('super_admin') && !roles.has('purchaser')) return false
  const conditions = [CONTRACT_WORKSPACE_VISIBLE_SQL]
  const values: Array<string | number | string[]> = [exportId]
  applyContractVisibility(conditions, values, roles, unionId)
  const archivePurchaser = roles.has('purchaser') ? values.push(unionId) : 0
  // No soft-delete condition: the saved file still contains deleted items.
  // Evaluate visibility as a column, not a WHERE filter: one denied or missing
  // item must reject the entire original file, never disappear from the check.
  const result = await pool.query<{
    contract_id: string | null
    current_production_quote_id: string | null
    production_quote_id: string | null
    production_quote_payload: unknown
    own_training_archive: boolean
    readable: boolean
    record_count: number
  }>(
    `SELECT c.id AS contract_id, pq.id AS current_production_quote_id,
            archive_quote.id AS production_quote_id, archive_quote.payload AS production_quote_payload,
            ${archivePurchaser ? `(${purchaserTrainingBatchSql('archive_quote')} AND archive_quote.purchaser_union_id = $${archivePurchaser})` : 'FALSE'} AS own_training_archive,
            COALESCE((${conditions.join(' AND ')}), false) AS readable, archive_record.record_count
       FROM contract_export_items archive_item
       JOIN contract_export_records archive_record ON archive_record.id = archive_item.export_id
       LEFT JOIN supplier_contracts c ON c.id = archive_item.contract_id
       LEFT JOIN production_quotes pq ON pq.id = c.production_quote_id
       LEFT JOIN production_quotes archive_quote ON archive_quote.id = archive_item.production_quote_id
      WHERE archive_item.export_id = $1`,
    values,
  )
  return result.rows.length > 0 && result.rows.every(row => row.contract_id
    && row.record_count === result.rows.length
    && row.current_production_quote_id && row.production_quote_id && row.readable === true
    // Contract payloads and labor history do not own the persistent test mark.
    // Current visibility uses pq above; saved membership uses its exact parent.
    && (canAccessTestRecord({ payload: row.production_quote_payload }, unionId) || row.own_training_archive === true))
}
