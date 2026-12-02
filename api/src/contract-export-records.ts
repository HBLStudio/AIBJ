import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool, PoolClient } from 'pg'
import { DEFAULT_FEISHU_EXPORT_TABLE_ID, type AppConfig } from '../../shared/config.js'
import { createBitableRecord, findBitableRecordByField, uploadBitableFile } from './feishu-base.js'

export const CONTRACT_EXPORT_RELATED_RECORD_TYPE = '合同下发记录'
export const CONTRACT_EXPORT_XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
export const CONTRACT_EXPORT_DOWNLOAD_COUNT = 1

type QueryClient = Pick<PoolClient, 'query'>

export type ContractExportFileAsset = {
  assetId: string
  storagePath: string
  absolutePath: string
  sha256: string
  byteSize: number
}

export function contractExportRecordFeishuFields(input: {
  exportId: string
  exportedAtMs: number
  relatedRecordIds: string[]
  actorUnionId?: string | null
  fileToken?: string | null
}) {
  const related = [...new Set(input.relatedRecordIds.map((id) => id.trim()).filter(Boolean))]
  // 飞书「导出角色」选项当前为空，不能写入未知单选值。
  return {
    导出记录ID: input.exportId,
    导出时间: input.exportedAtMs,
    关联记录类型: CONTRACT_EXPORT_RELATED_RECORD_TYPE,
    ...(input.actorUnionId ? { 导出人: [{ id: input.actorUnionId }] } : {}),
    ...(input.fileToken ? { 导出文件: [{ file_token: input.fileToken }] } : {}),
    下载次数: CONTRACT_EXPORT_DOWNLOAD_COUNT,
    ...(related.length ? { 关联记录ID: related.join(',') } : {}),
  }
}

export async function persistContractExportFile(
  config: Pick<AppConfig, 'BUSINESS_DATA_DIR'>,
  input: { exportId: string; buffer: Buffer },
): Promise<ContractExportFileAsset> {
  const assetId = crypto.randomUUID()
  const storagePath = path.posix.join('contract-export-assets', input.exportId, `${assetId}.xlsx`)
  const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
  await fs.mkdir(path.dirname(absolutePath), { recursive: true })
  await fs.writeFile(absolutePath, input.buffer)
  return {
    assetId,
    storagePath,
    absolutePath,
    sha256: crypto.createHash('sha256').update(input.buffer).digest('hex'),
    byteSize: input.buffer.byteLength,
  }
}

export async function insertContractExportArchive(
  client: QueryClient,
  input: {
    exportId: string
    actorId: string
    actingAsRole: string | null
    fileName: string
    recordCount: number
    exportedAt: Date
    purchaseBatchNo: string
    asset: Pick<ContractExportFileAsset, 'assetId' | 'storagePath' | 'sha256' | 'byteSize'>
  },
) {
  await client.query(
    `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
     VALUES ($1, $2, $3, $4, $5, $6, 'contract_export')`,
    [
      input.asset.assetId,
      input.asset.storagePath,
      input.fileName,
      CONTRACT_EXPORT_XLSX_TYPE,
      input.asset.byteSize,
      input.asset.sha256,
    ],
  )
  await client.query(
    `INSERT INTO contract_export_records
       (id, actor_id, acting_as_role, file_name, record_count, exported_at, file_asset_id, sync_status, purchase_batch_no)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'local', $8)`,
    [
      input.exportId,
      input.actorId,
      input.actingAsRole,
      input.fileName,
      input.recordCount,
      input.exportedAt,
      input.asset.assetId,
      input.purchaseBatchNo,
    ],
  )
}

export async function writeContractExportRecord(pool: Pick<Pool, 'query'>, config: AppConfig, exportId: string) {
  const baseToken = config.FEISHU_ROLE_BASE_TOKEN
  const tableId = config.FEISHU_EXPORT_TABLE_ID ?? DEFAULT_FEISHU_EXPORT_TABLE_ID
  if (!baseToken) throw new Error('feishu_role_base_not_configured')
  const result = await pool.query<{
    file_asset_id: string | null
    feishu_record_id: string | null
    file_name: string
    exported_at: Date | string
    storage_path: string | null
    original_name: string | null
    content_type: string | null
    feishu_union_id: string | null
  }>(
    `SELECT e.file_asset_id, e.feishu_record_id, e.file_name, e.exported_at,
            a.storage_path, a.original_name, a.content_type, u.feishu_union_id
       FROM contract_export_records e
       LEFT JOIN file_assets a ON a.id = e.file_asset_id AND a.deleted_at IS NULL
       LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.id = $1`,
    [exportId],
  )
  const record = result.rows[0]
  if (!record) throw new Error('contract_export_record_not_found')
  if (record.feishu_record_id) return record.feishu_record_id
  await pool.query("UPDATE contract_export_records SET sync_status = 'running' WHERE id = $1", [exportId])
  try {
    const existing = await findBitableRecordByField(config, baseToken, tableId, '导出记录ID', exportId)
    if (existing?.record_id) {
      await pool.query(
        "UPDATE contract_export_records SET feishu_record_id = $2, sync_status = 'synced' WHERE id = $1",
        [exportId, existing.record_id],
      )
      return existing.record_id
    }
    if (!record.file_asset_id || !record.storage_path) throw new Error('contract_export_file_missing')
    let buffer: Buffer
    try {
      buffer = await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, record.storage_path))
    } catch {
      throw new Error('contract_export_file_missing')
    }
    if (!buffer.length) throw new Error('contract_export_file_missing')
    const fileToken = await uploadBitableFile(
      config,
      {
        filename: record.original_name || record.file_name,
        mimetype: record.content_type ?? CONTRACT_EXPORT_XLSX_TYPE,
        buffer,
      },
      baseToken,
      'bitable_file',
    )
    const items = await pool.query<{ feishu_record_id: string | null }>(
      `SELECT feishu_record_id
         FROM contract_export_items
        WHERE export_id = $1 AND feishu_record_id IS NOT NULL AND btrim(feishu_record_id) <> ''
        ORDER BY created_at ASC, id ASC`,
      [exportId],
    )
    const relatedRecordIds = items.rows.flatMap((row) => {
      const id = row.feishu_record_id?.trim()
      return id ? [id] : []
    })
    const actorUnionId = record.feishu_union_id?.trim() || null
    const created = await createBitableRecord(
      config,
      baseToken,
      tableId,
      contractExportRecordFeishuFields({
        exportId,
        exportedAtMs: new Date(record.exported_at).getTime(),
        relatedRecordIds,
        actorUnionId,
        fileToken,
      }),
    )
    await pool.query(
      "UPDATE contract_export_records SET feishu_record_id = $2, sync_status = 'synced' WHERE id = $1",
      [exportId, created.record_id],
    )
    return created.record_id
  } catch (error) {
    await pool.query(
      "UPDATE contract_export_records SET sync_status = 'failed' WHERE id = $1 AND feishu_record_id IS NULL",
      [exportId],
    ).catch(() => undefined)
    throw error
  }
}
