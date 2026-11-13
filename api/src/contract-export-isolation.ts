import type { Pool } from 'pg'
import { canAccessTestRecord, canViewTestRecords } from './test-record-scope.js'

export async function canDownloadContractArchive(pool: Pool, exportId: string, unionId: string) {
  if (canViewTestRecords(unionId)) return true
  // No soft-delete condition: the saved file still contains deleted items.
  const result = await pool.query<{
    contract_id: string | null
    payload: unknown
    production_quote_payload: unknown
  }>(
    `SELECT archive_contract.id AS contract_id, archive_contract.payload,
            archive_quote.payload AS production_quote_payload
       FROM contract_export_items archive_item
       LEFT JOIN supplier_contracts archive_contract ON archive_contract.id = archive_item.contract_id
       LEFT JOIN production_quotes archive_quote ON archive_quote.id = archive_item.production_quote_id
      WHERE archive_item.export_id = $1`,
    [exportId],
  )
  return result.rows.length > 0 && result.rows.every(row => row.contract_id
    && canAccessTestRecord(row, unionId)
    && canAccessTestRecord({ payload: row.production_quote_payload }, unionId))
}
