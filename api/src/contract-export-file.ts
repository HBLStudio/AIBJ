import type { Pool } from 'pg'

export type ContractArchiveFile = {
  file_name: string
  file_asset_id: string | null
  storage_path: string | null
  sha256: string | null
  content_type: string | null
  original_name: string | null
}

export async function loadContractArchiveFile(pool: Pool, exportId: string, contractId?: string) {
  const result = await pool.query<ContractArchiveFile>(
    `SELECT e.file_name, e.file_asset_id, a.storage_path, a.sha256, a.content_type, a.original_name
       FROM contract_export_records e
       ${contractId ? 'JOIN contract_export_items i ON i.export_id = e.id AND i.contract_id = $2' : ''}
       LEFT JOIN file_assets a ON a.id = e.file_asset_id AND a.deleted_at IS NULL
      WHERE e.id = $1 LIMIT 1`,
    contractId ? [exportId, contractId] : [exportId],
  )
  return result.rows[0] ?? null
}

/** Bytes already read must still be the same active file of the same archive. */
export function sameContractArchiveFile(before: ContractArchiveFile, after: ContractArchiveFile | null) {
  return Boolean(after && before.file_asset_id === after.file_asset_id
    && before.storage_path === after.storage_path && before.sha256 === after.sha256)
}
