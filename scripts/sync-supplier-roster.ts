import '../shared/load-env.js'
import { Client } from 'pg'
import { loadConfig, supplierRosterBaseToken, supplierRosterTableId } from '../shared/config.js'
import { SUPPLIER_ROSTER_NAME_FIELD, SUPPLIER_ROSTER_TABLE } from '../shared/reference-config.js'
import {
  mergeInboundReferenceFields,
  normalizeReferenceInboundFields,
  referencePayloadFields,
  scalarReferenceValue,
} from '../shared/reference-data-fields.js'
import { listBitableRecords } from '../api/src/feishu-base.js'

const config = loadConfig()
const baseToken = supplierRosterBaseToken(config)
const tableId = supplierRosterTableId(config)
if (!baseToken) throw new Error('FEISHU_SUPPLIER_ROSTER_BASE_TOKEN or FEISHU_LABOR_CONTRACT_BASE_TOKEN is required')
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')

const records = await listBitableRecords(config, baseToken, tableId)
if (!records.length) throw new Error('supplier_roster_empty_snapshot_refused')

const names = new Set<string>()
const normalizedRecords = records.map((record) => {
  const fields = record.fields ?? {}
  const name = scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD])
  if (!name) throw new Error('reference_supplier_name_required')
  names.add(name)
  return { recordId: record.record_id, name, fields }
})
const recordsByName = new Map<string, typeof normalizedRecords>()
for (const record of normalizedRecords) recordsByName.set(record.name, [...(recordsByName.get(record.name) ?? []), record])
const remoteRecordIds = new Set(normalizedRecords.map((record) => record.recordId))

function personUnionId(value: unknown) {
  const candidate = Array.isArray(value) ? value[0] : value
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return ''
  const id = (candidate as Record<string, unknown>).id
  return typeof id === 'string' && id.startsWith('on_') ? id : ''
}

const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
let inserted = 0
let updated = 0
let deleted = 0
let coalescedDuplicates = 0
try {
  await client.query('BEGIN')
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ['supplier-roster-full-sync'])
  await client.query(
    `INSERT INTO feishu_tables (app_token, table_id, table_name, entity_type, sync_scope, enabled, last_synced_at)
     VALUES ($1, $2, $3, 'reference', 'reference', true, now())
     ON CONFLICT (app_token, table_id) DO UPDATE
     SET table_name = EXCLUDED.table_name, entity_type = EXCLUDED.entity_type,
         sync_scope = EXCLUDED.sync_scope, enabled = true, last_synced_at = now(), updated_at = now()`,
    [baseToken, tableId, SUPPLIER_ROSTER_TABLE],
  )

  const existing = await client.query<{
    id: string
    business_id: string
    feishu_record_id: string | null
    payload: unknown
    sync_status: string
    deleted_at: Date | string | null
  }>(
    `SELECT id, business_id, feishu_record_id, payload, sync_status, deleted_at
       FROM reference_records WHERE category = $1 FOR UPDATE`,
    [SUPPLIER_ROSTER_TABLE],
  )
  const byRecordId = new Map(existing.rows.filter((row) => row.feishu_record_id).map((row) => [row.feishu_record_id!, row]))
  const activeByName = new Map<string, typeof existing.rows[number]>()
  let nextBusinessId = existing.rows.reduce((max, row) => {
    const value = /^\d+$/.test(row.business_id) ? Number(row.business_id) : 0
    return Math.max(max, Number.isSafeInteger(value) ? value : 0)
  }, 0) + 1
  for (const row of existing.rows) {
    if (row.deleted_at) continue
    const name = scalarReferenceValue(referencePayloadFields(row.payload)[SUPPLIER_ROSTER_NAME_FIELD])
    if (name) activeByName.set(name, row)
  }

  const matchedLocalIds = new Set<string>()
  const activeRecordIds: string[] = []
  for (const [name, group] of recordsByName) {
    const sameName = activeByName.get(name)
    const linked = sameName?.feishu_record_id ? group.find((record) => record.recordId === sameName.feishu_record_id) : undefined
    const orderedGroup = linked ? [linked, ...group.filter((record) => record !== linked)] : group
    const current = orderedGroup.map((record) => byRecordId.get(record.recordId)).find((row) => row && !row.deleted_at) ?? sameName
    if (current && matchedLocalIds.has(current.id)) throw new Error('reference_supplier_name_duplicate')
    if (current) matchedLocalIds.add(current.id)
    const localPurchaser = current ? scalarReferenceValue(referencePayloadFields(current.payload)['采购员']) : ''
    const fallbackPurchaser = localPurchaser || orderedGroup.map((record) => personUnionId(record.fields['采购员'])).find(Boolean) || ''
    const checkedGroup = orderedGroup.map((record) => ({
      ...record,
      normalizedFields: normalizeReferenceInboundFields(SUPPLIER_ROSTER_TABLE, record.fields, fallbackPurchaser),
    }))
    if (!current && !scalarReferenceValue(checkedGroup[0]?.normalizedFields['采购员'])) {
      throw new Error('reference_purchaser_required')
    }
    const duplicateSignatures = new Set(checkedGroup.map((record) => JSON.stringify([
      scalarReferenceValue(record.normalizedFields['供应商名称']),
      scalarReferenceValue(record.normalizedFields['采购员']),
    ])))
    if (duplicateSignatures.size > 1) throw new Error('supplier_roster_duplicate_conflict')
    if (checkedGroup.length > 1) coalescedDuplicates += checkedGroup.length - 1
    const record = checkedGroup[0]!
    if (current?.feishu_record_id && current.feishu_record_id !== record.recordId && remoteRecordIds.has(current.feishu_record_id)) {
      throw new Error(`supplier_roster_record_link_conflict:${name}:${current.feishu_record_id}:${record.recordId}`)
    }
    const businessId = current?.business_id || String(nextBusinessId++)
    const inboundFields = { ...record.normalizedFields, 序号: businessId }
    const fields = current?.sync_status === 'pending'
      ? mergeInboundReferenceFields(SUPPLIER_ROSTER_TABLE, referencePayloadFields(current.payload), inboundFields)
      : inboundFields
    const payload = { source: { table_id: tableId, revision: null }, fields }

    if (current) {
      await client.query(
        `UPDATE reference_records
            SET business_id = $2, feishu_record_id = $3, payload = $4, synced_at = now(), deleted_at = NULL,
                sync_status = CASE WHEN sync_status = 'pending' THEN 'pending' ELSE 'synced' END,
                last_sync_error = CASE WHEN sync_status = 'pending' THEN last_sync_error ELSE NULL END
          WHERE id = $1`,
        [current.id, businessId, record.recordId, JSON.stringify(payload)],
      )
      updated += 1
    } else {
      await client.query(
        `INSERT INTO reference_records (category, business_id, feishu_record_id, source_version, payload, synced_at, deleted_at, sync_status)
         VALUES ($1, $2, $3, 1, $4, now(), NULL, 'synced')`,
        [SUPPLIER_ROSTER_TABLE, businessId, record.recordId, JSON.stringify(payload)],
      )
      inserted += 1
    }
    activeRecordIds.push(record.recordId)
  }

  const stale = await client.query(
    `UPDATE reference_records
        SET deleted_at = now(), synced_at = now(), sync_status = 'synced', last_sync_error = NULL
      WHERE category = $1 AND deleted_at IS NULL AND feishu_record_id IS NOT NULL
        AND NOT (feishu_record_id = ANY($2::text[]))`,
    [SUPPLIER_ROSTER_TABLE, activeRecordIds],
  )
  deleted = Number(stale.rowCount ?? 0)
  const verification = await client.query<{ linked_count: string }>(
    `SELECT COUNT(*) FILTER (WHERE deleted_at IS NULL AND feishu_record_id IS NOT NULL)::text AS linked_count
       FROM reference_records WHERE category = $1`,
    [SUPPLIER_ROSTER_TABLE],
  )
  if (Number(verification.rows[0]?.linked_count ?? 0) !== names.size) throw new Error('supplier_roster_active_link_count_mismatch')
  await client.query('COMMIT')
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  throw error
} finally {
  await client.end()
}

console.info(`Supplier roster reconciled: remote=${normalizedRecords.length}, unique=${names.size}, coalescedDuplicates=${coalescedDuplicates}, inserted=${inserted}, updated=${updated}, softDeleted=${deleted}.`)
