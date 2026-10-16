import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { DEFAULT_FEISHU_SAVE_TABLE_ID, type AppConfig } from '../../shared/config.js'
import { createBitableRecord, findBitableRecordByField } from './feishu-base.js'

export const CONTRACT_SAVE_RELATED_RECORD_TYPE = '供应商合同记录'

type QueryClient = Pick<PoolClient, 'query'>

export function contractSaveRecordFeishuFields(input: {
  saveRecordId: string
  action: string
  beforeValue: unknown
  afterValue: unknown
  relatedRecordId: string
  actorUnionId?: string | null
  savedAt?: number
}) {
  return {
    保存时间: input.savedAt ?? Date.now(),
    保存前数据: JSON.stringify({ action: input.action, data: input.beforeValue }),
    保存后数据: JSON.stringify({ action: input.action, data: input.afterValue }),
    ...(input.actorUnionId ? { 保存人: [{ id: input.actorUnionId }] } : {}),
    保存记录ID: input.saveRecordId,
    关联记录类型: CONTRACT_SAVE_RELATED_RECORD_TYPE,
    关联记录ID: input.relatedRecordId,
  }
}

export async function insertContractSaveRecord(
  client: QueryClient,
  input: {
    contractId: string
    actorId: string | null
    action: string
    beforeValue: unknown
    afterValue: unknown
  },
) {
  const saveRecordId = crypto.randomUUID()
  await client.query(
    `SELECT pq.feishu_record_id
       FROM supplier_contracts c
       JOIN production_quotes pq ON pq.id = c.production_quote_id
      WHERE c.id = $1 AND c.deleted_at IS NULL
      FOR UPDATE OF c`,
    [input.contractId],
  )
  const versionResult = await client.query<{ version: string | number }>(
    'SELECT COALESCE(MAX(version), 0) + 1 AS version FROM contract_save_records WHERE supplier_contract_id = $1',
    [input.contractId],
  )
  const version = Number(versionResult.rows[0]?.version ?? 1)
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('contract_save_record_version_invalid')
  await client.query(
    `INSERT INTO contract_save_records (id, supplier_contract_id, actor_id, action, version, before_value, after_value)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [saveRecordId, input.contractId, input.actorId, input.action, version, input.beforeValue, input.afterValue],
  )
  return saveRecordId
}

export async function writeContractSaveRecord(pool: Pick<Pool, 'query'>, config: AppConfig, saveRecordId: string) {
  const baseToken = config.FEISHU_ROLE_BASE_TOKEN
  const tableId = config.FEISHU_SAVE_TABLE_ID ?? DEFAULT_FEISHU_SAVE_TABLE_ID
  if (!baseToken) throw new Error('feishu_role_base_not_configured')
  const result = await pool.query<{
    supplier_contract_id: string
    actor_id: string | null
    action: string
    before_value: unknown
    after_value: unknown
    feishu_record_id: string | null
  }>(
    'SELECT supplier_contract_id, actor_id, action, before_value, after_value, feishu_record_id FROM contract_save_records WHERE id = $1',
    [saveRecordId],
  )
  const save = result.rows[0]
  if (!save) throw new Error('contract_save_record_not_found')
  if (save.feishu_record_id) return save.feishu_record_id
  const contract = await pool.query<{ feishu_record_id: string | null }>(
    `SELECT pq.feishu_record_id
       FROM supplier_contracts c
       JOIN production_quotes pq ON pq.id = c.production_quote_id
      WHERE c.id = $1`,
    [save.supplier_contract_id],
  )
  const recordId = contract.rows[0]?.feishu_record_id
  if (!recordId) throw new Error('contract_feishu_record_missing')
  const existing = await findBitableRecordByField(config, baseToken, tableId, '保存记录ID', saveRecordId)
  if (existing?.record_id) {
    await pool.query("UPDATE contract_save_records SET feishu_record_id = $2, sync_status = 'synced' WHERE id = $1", [saveRecordId, existing.record_id])
    return existing.record_id
  }
  const actor = save.actor_id
    ? await pool.query<{ feishu_union_id: string }>('SELECT feishu_union_id FROM users WHERE id = $1', [save.actor_id])
    : { rows: [] as Array<{ feishu_union_id: string }> }
  const actorUnionId = actor.rows[0]?.feishu_union_id
  const created = await createBitableRecord(
    config,
    baseToken,
    tableId,
    contractSaveRecordFeishuFields({
      saveRecordId,
      action: save.action,
      beforeValue: save.before_value,
      afterValue: save.after_value,
      relatedRecordId: recordId,
      actorUnionId,
    }),
  )
  await pool.query("UPDATE contract_save_records SET feishu_record_id = $2, sync_status = 'synced' WHERE id = $1", [saveRecordId, created.record_id])
  return created.record_id
}
