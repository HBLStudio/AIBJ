import type { Pool, PoolClient, QueryResult } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { supplierRosterBaseToken, supplierRosterTableId } from '../../shared/config.js'
import { SUPPLIER_ROSTER_TABLE, referenceIdFieldFor, writesReferenceToFeishu } from '../../shared/reference-config.js'
import {
  feishuWriteFieldSchema,
  mergeWritebackReferenceFields,
  referencePayloadFields,
  remoteBusinessIdNeedsWrite,
  toFeishuWriteFieldsWithBusinessId,
  type FeishuWriteFieldSchema,
} from '../../shared/reference-data-fields.js'
import { enqueueJob } from './job-enqueue.js'
import { createBitableRecord, deleteBitableRecord, getBitableRecord, listBitableFields, updateBitableRecord } from './feishu-base.js'

type ReferenceWriteClient = Pick<Pool, 'query'>

type ReferenceWriteRow = {
  id: string
  category: string
  business_id: string | null
  feishu_record_id: string | null
  source_version: number | string
  deleted_at: Date | string | null
  payload: unknown
}

function payloadTableId(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const source = (payload as Record<string, unknown>).source
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null
  const tableId = (source as Record<string, unknown>).table_id
  return typeof tableId === 'string' && tableId.trim() ? tableId : null
}

function isRecordMissing(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /RecordIdNotFound|recordidnotfound|1254043/i.test(message)
}

async function resolveTableId(pool: ReferenceWriteClient, config: AppConfig, row: ReferenceWriteRow) {
  const fromPayload = payloadTableId(row.payload)
  if (fromPayload) return fromPayload
  const result = await pool.query<{ table_id: string }>(
    `SELECT table_id
       FROM feishu_tables
      WHERE app_token = $1 AND table_name = $2 AND entity_type = 'reference' AND enabled = true
      LIMIT 1`,
    [row.category === SUPPLIER_ROSTER_TABLE ? supplierRosterBaseToken(config) : config.FEISHU_QUOTE_BASE_TOKEN, row.category],
  )
  return result.rows[0]?.table_id ?? (row.category === SUPPLIER_ROSTER_TABLE ? supplierRosterTableId(config) : null)
}

async function loadReferenceWriteRow(pool: ReferenceWriteClient, referenceId: string) {
  const result = await pool.query<ReferenceWriteRow>(
    `SELECT id, category, business_id, feishu_record_id, source_version, deleted_at, payload
       FROM reference_records
      WHERE id = $1`,
    [referenceId],
  )
  return result.rows[0] ?? null
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalize(record[key])]))
  }
  return value
}

function writeSnapshot(row: ReferenceWriteRow, schema?: FeishuWriteFieldSchema) {
  if (row.deleted_at) return { deleted: true as const }
  return {
    deleted: false as const,
    fields: toFeishuWriteFieldsWithBusinessId(row.category, referencePayloadFields(row.payload), row.business_id, schema),
  }
}

function sameWriteSnapshot(left: unknown, right: unknown) {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right))
}

async function attachFeishuRecordId(pool: ReferenceWriteClient, id: string, recordId: string) {
  await pool.query(
    `UPDATE reference_records
        SET feishu_record_id = COALESCE(feishu_record_id, $2)
      WHERE id = $1 AND feishu_record_id IS NULL`,
    [id, recordId],
  )
}

async function markWriteSynced(
  pool: ReferenceWriteClient,
  row: ReferenceWriteRow,
  remote: { record_id: string; fields?: Record<string, unknown> } | null,
  tableId: string,
) {
  const localFields = referencePayloadFields(row.payload)
  const fields = remote?.fields ? mergeWritebackReferenceFields(row.category, localFields, remote.fields) : localFields
  const payload = {
    source: { table_id: tableId, revision: null },
    fields,
  }
  const result = await pool.query(
    `UPDATE reference_records
        SET feishu_record_id = COALESCE($3, feishu_record_id),
            payload = CASE WHEN deleted_at IS NULL THEN $4::jsonb ELSE payload END,
            sync_status = 'synced',
            last_sync_error = NULL,
            synced_at = now()
      WHERE id = $1 AND source_version = $2`,
    [row.id, Number(row.source_version), remote?.record_id ?? row.feishu_record_id, JSON.stringify(payload)],
  )
  return Number((result as QueryResult).rowCount ?? 0)
}

async function enqueueReferenceWriteFollowUp(pool: ReferenceWriteClient, referenceId: string) {
  await enqueueJob(pool, 'feishu.reference.write', { referenceId })
}

async function finalizeWrite(
  pool: ReferenceWriteClient,
  original: ReferenceWriteRow,
  remote: { record_id: string; fields?: Record<string, unknown> } | null,
  tableId: string,
  schema?: FeishuWriteFieldSchema,
) {
  const current = await loadReferenceWriteRow(pool, original.id)
  if (!current) return
  if (!sameWriteSnapshot(writeSnapshot(original, schema), writeSnapshot(current, schema))) {
    await enqueueReferenceWriteFollowUp(pool, current.id)
    return
  }
  const marked = await markWriteSynced(pool, current, remote, tableId)
  if (marked === 0) await enqueueReferenceWriteFollowUp(pool, current.id)
}

async function ensureRemoteBusinessId(
  config: AppConfig,
  baseToken: string,
  tableId: string,
  recordId: string,
  category: string,
  businessId: string | null,
  remote: { record_id: string; fields?: Record<string, unknown> },
) {
  if (!remoteBusinessIdNeedsWrite(category, businessId, remote.fields)) return remote
  const idField = referenceIdFieldFor(category)
  await updateBitableRecord(config, baseToken, tableId, recordId, { [idField]: businessId })
  const verified = await getBitableRecord(config, baseToken, tableId, recordId)
  if (remoteBusinessIdNeedsWrite(category, businessId, verified.fields)) {
    throw new Error('feishu_reference_id_missing')
  }
  return verified
}

async function markLocalOnlySynced(pool: ReferenceWriteClient, original: ReferenceWriteRow) {
  const current = await loadReferenceWriteRow(pool, original.id)
  if (!current) return
  const result = await pool.query(
    `UPDATE reference_records
        SET sync_status = 'synced',
            last_sync_error = NULL,
            synced_at = now()
      WHERE id = $1 AND source_version = $2`,
    [current.id, Number(current.source_version)],
  )
  if (Number((result as QueryResult).rowCount ?? 0) === 0) {
    await enqueueReferenceWriteFollowUp(pool, current.id)
  }
}

async function releaseWriteConnection(client: PoolClient, referenceId: string, locked: boolean) {
  try {
    if (locked) await client.query('SELECT pg_advisory_unlock(hashtext($1))', [`reference-write:${referenceId}`])
  } catch (error) {
    client.release(true)
    throw error
  }
  client.release()
}

export async function writeReferenceRecordToFeishu(dbPool: Pool, config: AppConfig, referenceId: string) {
  const pool = await dbPool.connect()
  let locked = false
  try {
    await pool.query('SELECT pg_advisory_lock(hashtext($1))', [`reference-write:${referenceId}`])
    locked = true
    const row = await loadReferenceWriteRow(pool, referenceId)
    if (!row) return
    if (!writesReferenceToFeishu(row.category)) {
      await markLocalOnlySynced(pool, row)
      return
    }
    const baseToken = row.category === SUPPLIER_ROSTER_TABLE
      ? supplierRosterBaseToken(config)
      : config.FEISHU_QUOTE_BASE_TOKEN
    if (!baseToken) throw new Error('feishu_quote_base_not_configured')
    const tableId = await resolveTableId(pool, config, row)
    if (!tableId) throw new Error('reference_table_id_missing')

    try {
      if (row.deleted_at) {
        if (row.feishu_record_id) {
          try {
            await deleteBitableRecord(config, baseToken, tableId, row.feishu_record_id)
          } catch (error) {
            if (!isRecordMissing(error)) throw error
          }
        }
        await finalizeWrite(pool, row, null, tableId)
        return
      }

      const localFields = referencePayloadFields(row.payload)
      const schema = feishuWriteFieldSchema(await listBitableFields(config, baseToken, tableId))
      if (!Object.keys(schema).length) throw new Error('reference_field_schema_missing')
      const writeFields = toFeishuWriteFieldsWithBusinessId(row.category, localFields, row.business_id, schema)
      let recordId = row.feishu_record_id
      if (!recordId) {
        const created = await createBitableRecord(config, baseToken, tableId, writeFields)
        recordId = created.record_id
        await attachFeishuRecordId(pool, row.id, recordId)
      } else {
        await updateBitableRecord(config, baseToken, tableId, recordId, writeFields)
      }
      let remote = await getBitableRecord(config, baseToken, tableId, recordId)
      remote = await ensureRemoteBusinessId(config, baseToken, tableId, recordId, row.category, row.business_id, remote)
      await finalizeWrite(pool, row, remote, tableId, schema)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await pool.query(
        `UPDATE reference_records SET last_sync_error = $2 WHERE id = $1`,
        [row.id, message.slice(0, 500)],
      )
      throw error
    }
  } finally {
    await releaseWriteConnection(pool, referenceId, locked)
  }
}
