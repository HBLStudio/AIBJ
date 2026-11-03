import type { Pool } from 'pg'
import { applyDerivedReferenceFields, foldReferenceAliasValues, referencePayloadFields, scalarReferenceValue } from '../../shared/reference-data-fields.js'
import { STONE_TABLE } from '../../shared/reference-config.js'
import { deriveStoneSpecificationDimensions } from '../../shared/stone-specification.js'
import {
  applyReferenceAuditValues,
  loadReferenceUserNames,
  type ReferenceActor,
  type ReferenceAuditRow,
} from './reference-data-audit.js'
import { enqueueJob } from './job-enqueue.js'
import { publicReferenceImages } from './stone-shape-catalog.js'

export type Queryable = Pick<Pool, 'query'>
export type { ReferenceActor }

export type ReferenceDataRecord = {
  id: string
  category: string
  businessId: string
  feishuRecordId: string | null
  sourceVersion: number
  syncStatus: string
  lastSyncError: string | null
  values: Record<string, string>
  images: Array<{ id?: string; label: string; name: string; url: string }>
}

export type ReferenceRecordRow = {
  id: string
  category: string
  business_id: string | null
  feishu_record_id: string | null
  source_version: number | string
  sync_status: string
  last_sync_error: string | null
  payload: unknown
} & ReferenceAuditRow

export const REFERENCE_RECORD_COLUMNS = `id, category, business_id, feishu_record_id, source_version, sync_status, last_sync_error, payload, created_at, created_by_union_id, updated_at, updated_by_union_id`

export function toPublicRecord(row: ReferenceRecordRow, names?: Map<string, string>): ReferenceDataRecord {
  const fields = applyDerivedReferenceFields(row.category, referencePayloadFields(row.payload))
  const businessId = row.business_id ?? ''
  const values: Record<string, string> = {}
  for (const [name, value] of Object.entries(fields)) {
    values[name] = scalarReferenceValue(value)
  }
  applyReferenceAuditValues(values, row, names)
  const folded = foldReferenceAliasValues(row.category, values)
  if (row.category === STONE_TABLE) {
    const dimensions = deriveStoneSpecificationDimensions(folded['石头规格'])
    for (const [name, value] of Object.entries(dimensions)) folded[name] = value == null ? '' : String(value)
  }
  return {
    id: row.id,
    category: row.category,
    businessId,
    feishuRecordId: row.feishu_record_id,
    sourceVersion: Number(row.source_version),
    syncStatus: row.sync_status,
    lastSyncError: row.last_sync_error,
    values: folded,
    images: publicReferenceImages(row.category, businessId, row.payload),
  }
}

export async function toPublicRecordWithNames(client: Queryable, row: ReferenceRecordRow) {
  const names = await loadReferenceUserNames(client, [row.created_by_union_id, row.updated_by_union_id])
  return toPublicRecord(row, names)
}

export async function enqueueReferenceWrite(
  client: Queryable,
  referenceId: string,
  actor: ReferenceActor,
  action: string,
  beforeValue: unknown,
  afterValue: unknown,
  options?: { writeToFeishu?: boolean },
) {
  await client.query(
    `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
     VALUES ($1, $2, $3, $4, 'reference_record', $5, $6::jsonb, $7::jsonb, 'web')`,
    [crypto.randomUUID(), actor.userId, actor.actingAsRole ?? null, action, referenceId, JSON.stringify(beforeValue ?? {}), JSON.stringify(afterValue ?? {})],
  )
  if (options?.writeToFeishu === false) return
  const outbox = await client.query<{ id: string }>(
    `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
     VALUES ('feishu.reference.write', 'reference_record', $1, $2, $3) RETURNING id`,
    [referenceId, { referenceId }, `feishu.reference.write:${crypto.randomUUID()}`],
  )
  await enqueueJob(client, 'feishu.reference.write', { referenceId, outboxId: outbox.rows[0]?.id })
}
