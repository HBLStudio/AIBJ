import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isStoredFileAssetId(value: string) {
  return UUID_RE.test(value)
}

export async function readStoredFileAsset(pool: Pool, config: AppConfig, assetId: string) {
  if (!isStoredFileAssetId(assetId)) return null
  const asset = await pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
    'SELECT storage_path, content_type, original_name FROM file_assets WHERE id = $1 AND deleted_at IS NULL',
    [assetId],
  )
  const file = asset.rows[0]
  if (!file) return null
  try {
    return {
      buffer: await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, file.storage_path)),
      contentType: file.content_type || 'application/octet-stream',
      filename: file.original_name,
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}
