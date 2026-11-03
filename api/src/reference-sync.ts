import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { supplierRosterBaseToken, supplierRosterTableId } from '../../shared/config.js'
import { SUPPLIER_ROSTER_PURCHASER_FIELD, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { businessIdFromReferenceFields, mergeInboundReferenceFields, normalizeReferenceInboundFields, preserveLocalReferenceImageFields, preserveSupplierLeadTimeField, referencePayloadFields, scalarReferenceValue } from '../../shared/reference-data-fields.js'
import { getBitableRecord } from './feishu-base.js'
import { enqueueSupplierRosterQuoteRefresh } from './supplier-roster-refresh.js'

function revisionValue(revision: string | undefined): number | null {
  if (revision === undefined) return null
  if (!/^\d+$/.test(revision)) throw new Error('reference_sync_revision_invalid')
  const value = Number(revision)
  if (!Number.isSafeInteger(value)) throw new Error('reference_sync_revision_invalid')
  return value
}

function referenceBaseToken(config: AppConfig, tableId: string) {
  if (tableId === supplierRosterTableId(config)) {
    const token = supplierRosterBaseToken(config)
    if (!token) throw new Error('feishu_supplier_roster_base_not_configured')
    return token
  }
  const token = config.FEISHU_QUOTE_BASE_TOKEN
  if (!token) throw new Error('feishu_quote_base_not_configured')
  return token
}

async function referenceTable(pool: Pick<Pool, 'query'>, config: AppConfig, tableId: string) {
  const baseToken = referenceBaseToken(config, tableId)
  const result = await pool.query<{ table_name: string }>(
    `SELECT table_name
     FROM feishu_tables
     WHERE app_token = $1
       AND table_id = $2
       AND entity_type = 'reference'
       AND sync_scope = 'reference'
       AND enabled = true`,
    [baseToken, tableId],
  )
  return result.rows[0]?.table_name ?? null
}

export async function isRegisteredReferenceTable(pool: Pick<Pool, 'query'>, config: AppConfig, tableId: string) {
  return Boolean(await referenceTable(pool, config, tableId))
}

export async function syncReferenceFromEvent(
  pool: Pool,
  config: AppConfig,
  input: { tableId: string; recordId: string; revision?: string; action: 'changed' | 'deleted' },
) {
  const category = await referenceTable(pool, config, input.tableId)
  if (!category) throw new Error('reference_table_not_registered')
  const suppliedRevision = revisionValue(input.revision)

  if (input.action === 'deleted') {
    if (suppliedRevision === null) throw new Error('reference_sync_revision_missing_for_delete')
    if (category === SUPPLIER_ROSTER_TABLE) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const removed = await client.query<{ payload: unknown }>(
          `UPDATE reference_records SET deleted_at = now(), synced_at = now(),
                  source_version = GREATEST(source_version, $3)
            WHERE category = $1 AND feishu_record_id = $2 AND deleted_at IS NULL
            RETURNING payload`,
          [category, input.recordId, suppliedRevision],
        )
        await enqueueSupplierRosterQuoteRefresh(client, config, {
          recordId: input.recordId, revision: suppliedRevision,
          supplierNames: removed.rows.map((row) => scalarReferenceValue(referencePayloadFields(row.payload).供应商名称)),
        })
        await client.query(
          `UPDATE feishu_tables SET source_revision = GREATEST(COALESCE(source_revision, 0), $2), last_synced_at = now()
            WHERE app_token = $1 AND table_id = $3`,
          [referenceBaseToken(config, input.tableId), suppliedRevision, input.tableId],
        )
        await client.query('COMMIT')
        return { category, deleted: removed.rowCount === 1 }
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        client.release()
      }
    }
    const pendingFilter = category === SUPPLIER_ROSTER_TABLE ? '' : "AND sync_status IS DISTINCT FROM 'pending'"
    const result = await pool.query(
      `UPDATE reference_records
       SET deleted_at = now(), synced_at = now(), source_version = GREATEST(source_version, $3)
       WHERE category = $1 AND feishu_record_id = $2 AND deleted_at IS NULL
         ${pendingFilter}`,
      [category, input.recordId, suppliedRevision],
    )
    const baseToken = referenceBaseToken(config, input.tableId)
    await pool.query(
      `UPDATE feishu_tables
       SET source_revision = GREATEST(COALESCE(source_revision, 0), $2), last_synced_at = now()
       WHERE app_token = $1 AND table_id = $3`,
      [baseToken, suppliedRevision, input.tableId],
    )
    return { category, deleted: result.rowCount === 1 }
  }

  const baseToken = referenceBaseToken(config, input.tableId)
  // A Bitable event carries only the changed record ID. Do not list the table here.
  const record = await getBitableRecord(config, baseToken, input.tableId, input.recordId)
  const rawFields = record.fields ?? {}

  const client = await pool.connect()
  let businessId = ''
  try {
    await client.query('BEGIN')
    let revision = suppliedRevision
    if (revision === null) {
      // Changed events fetch the current record, so use a locally monotonic version when Feishu omits one.
      const tableVersion = await client.query<{ source_revision: number | null }>(
        `SELECT source_revision FROM feishu_tables
         WHERE app_token = $1 AND table_id = $2
         FOR UPDATE`,
        [baseToken, input.tableId],
      )
      const recordVersion = await client.query<{ source_version: number | null }>(
        `SELECT source_version FROM reference_records
         WHERE category = $1 AND feishu_record_id = $2
         FOR UPDATE`,
        [category, input.recordId],
      )
      revision = Math.max(
        Number(tableVersion.rows[0]?.source_revision ?? 0),
        Number(recordVersion.rows[0]?.source_version ?? 0),
      ) + 1
    }
    const existing = await client.query<{
      business_id: string | null
      payload: unknown
      sync_status: string
      deleted_at: Date | string | null
      source_version: number | string | null
    }>(
      `SELECT business_id, payload, sync_status, deleted_at, source_version
         FROM reference_records
        WHERE category = $1 AND feishu_record_id = $2
        FOR UPDATE`,
      [category, input.recordId],
    )
    const current = existing.rows[0]
    let fields = normalizeReferenceInboundFields(
      category,
      rawFields,
    )
    if (category === SUPPLIER_ROSTER_TABLE && current) {
      fields = preserveSupplierLeadTimeField(fields, referencePayloadFields(current.payload))
    }
    if (category === SUPPLIER_ROSTER_TABLE && !current && !scalarReferenceValue(fields[SUPPLIER_ROSTER_PURCHASER_FIELD])) {
      throw new Error('reference_purchaser_required')
    }
    businessId = businessIdFromReferenceFields(category, fields) || current?.business_id || ''
    if (!businessId && category === SUPPLIER_ROSTER_TABLE) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ['supplier-roster-business-id'])
      const nextId = await client.query<{ next_id: string }>(
        `SELECT (COALESCE(MAX(CASE WHEN business_id ~ '^[0-9]+$' THEN business_id::bigint END), 0) + 1)::text AS next_id
           FROM reference_records WHERE category = $1`,
        [category],
      )
      businessId = nextId.rows[0]?.next_id ?? ''
    }
    if (!businessId) throw new Error('reference_business_id_missing')
    if (current?.sync_status === 'pending' && current.deleted_at) {
      await client.query('COMMIT')
      return { category, businessId, deleted: false }
    }
    const storedFields = category === SUPPLIER_ROSTER_TABLE ? { ...fields, 序号: businessId } : fields
    const inboundFields = preserveLocalReferenceImageFields(
      current ? referencePayloadFields(current.payload) : {},
      current?.sync_status === 'pending'
        ? mergeInboundReferenceFields(category, referencePayloadFields(current.payload), storedFields)
        : storedFields,
    )
    await client.query(
      `INSERT INTO reference_records (category, business_id, feishu_record_id, source_version, payload, synced_at, deleted_at, sync_status)
       VALUES ($1, $2, $3, $4, $5, now(), NULL, 'synced')
       ON CONFLICT (category, feishu_record_id) DO UPDATE
       SET business_id = CASE WHEN reference_records.sync_status = 'pending' THEN reference_records.business_id ELSE EXCLUDED.business_id END,
           source_version = CASE WHEN reference_records.sync_status = 'pending' THEN reference_records.source_version ELSE EXCLUDED.source_version END,
           payload = EXCLUDED.payload,
           synced_at = now(),
           deleted_at = CASE WHEN reference_records.sync_status = 'pending' THEN reference_records.deleted_at ELSE NULL END,
           last_sync_error = CASE WHEN reference_records.sync_status = 'pending' THEN reference_records.last_sync_error ELSE NULL END
       WHERE reference_records.sync_status = 'pending'
          OR reference_records.source_version <= EXCLUDED.source_version`,
      [category, businessId, record.record_id, revision, { source: { table_id: input.tableId, revision }, fields: inboundFields }],
    )
    await client.query(
      `UPDATE feishu_tables
       SET source_revision = GREATEST(COALESCE(source_revision, 0), $2), last_synced_at = now()
       WHERE app_token = $1 AND table_id = $3`,
      [baseToken, revision, input.tableId],
    )
    if (category === SUPPLIER_ROSTER_TABLE) {
      await enqueueSupplierRosterQuoteRefresh(client, config, {
        recordId: input.recordId, revision,
        supplierNames: [
          scalarReferenceValue(referencePayloadFields(current?.payload).供应商名称),
          scalarReferenceValue(fields.供应商名称),
        ],
      })
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }

  return { category, businessId, deleted: false }
}
