import type { Pool, PoolClient } from 'pg'
import { EXCHANGE_RATE_CATEGORY } from '../../shared/exchange-rate-workspace.js'
import { createExchangeRateWorkspaceRecord } from './exchange-rate-workspace.js'
import { assertSupplierCodeUnchanged } from './supplier-identity-fields.js'
import {
  STONE_SHAPE_CATALOG_TABLE,
  STONE_TABLE,
  SUPPLIER_ROSTER_NAME_FIELD,
  SUPPLIER_ROSTER_CODE_FIELD,
  SUPPLIER_ROSTER_LEAD_TIME_FIELD,
  SUPPLIER_ROSTER_PURCHASER_FIELD,
  SUPPLIER_ROSTER_TABLE,
  isKnownReferenceTable,
  writesReferenceToFeishu,
  referenceIdFieldFor,
  referenceSelectFieldNames,
} from '../../shared/reference-config.js'
import { formatReferenceBusinessId, referenceIdRuleFor } from '../../shared/reference-ids.js'
import {
  applyDerivedReferenceFields,
  isReferenceWritableField,
  referencePayloadFields,
  sanitizeEditorFields,
  scalarReferenceValue,
  unfoldReferenceDisplayFields,
} from '../../shared/reference-data-fields.js'
import type { ReferenceActor } from './reference-data-audit.js'
import { ReferenceDataError } from './reference-data-error.js'
import {
  assertStoneShapePairFields,
  ensureStoneShapeCatalog,
  findStoneShapeCatalogByPair,
  overlayStoneListImages,
} from './stone-shape-catalog.js'
import {
  enqueueReferenceWrite,
  REFERENCE_RECORD_COLUMNS,
  toPublicRecordWithNames,
  type Queryable,
  type ReferenceRecordRow,
} from './reference-data-shared.js'

function fail(code: string, statusCode: number): never {
  throw new ReferenceDataError(code, statusCode)
}

function requireCategory(category: string) {
  if (category === EXCHANGE_RATE_CATEGORY) fail('exchange_rate_readonly', 403)
  if (!isKnownReferenceTable(category)) fail('reference_table_unknown', 404)
  return category
}

function payloadSource(payload: unknown) {
  const fields = referencePayloadFields(payload)
  const root = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
  const source = root.source && typeof root.source === 'object' && !Array.isArray(root.source) ? root.source as Record<string, unknown> : {}
  return { fields, tableId: typeof source.table_id === 'string' ? source.table_id : null, revision: source.revision ?? null }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function storedEditorValue(value: unknown, currentValue: unknown, selectShaped: boolean) {
  if (!selectShaped && !isStringArray(currentValue)) return value
  if (value == null || value === '') return []
  return [String(value)]
}

async function selectShapedFieldNames(client: Queryable, category: string, names: string[]) {
  const selectNames = referenceSelectFieldNames(category)
  const forced = names.filter((name) => selectNames.includes(name))
  const candidates = names.filter((name) => name.trim())
  if (!candidates.length) return new Set<string>(forced)
  const result = await client.query<{ field_key: string }>(
    `SELECT DISTINCT field.field_key
       FROM reference_records
       CROSS JOIN LATERAL jsonb_each(COALESCE(payload->'fields', '{}'::jsonb)) AS field(field_key, field_value)
      WHERE category = $1 AND deleted_at IS NULL AND field.field_key = ANY($2::text[])
        AND jsonb_typeof(field.field_value) = 'array' AND jsonb_typeof(field.field_value->0) = 'string'`,
    [category, candidates],
  )
  return new Set([...forced, ...result.rows.map((row) => row.field_key)])
}

function mergeWritableFields(
  category: string,
  current: Record<string, unknown>,
  incoming: Record<string, unknown>,
  mode: 'create' | 'update',
  selectFields: Set<string>,
) {
  const unfolded = unfoldReferenceDisplayFields(category, incoming)
  const next = category === SUPPLIER_ROSTER_TABLE
    ? {
        [SUPPLIER_ROSTER_CODE_FIELD]: current[SUPPLIER_ROSTER_CODE_FIELD],
        [SUPPLIER_ROSTER_NAME_FIELD]: current[SUPPLIER_ROSTER_NAME_FIELD],
        [SUPPLIER_ROSTER_PURCHASER_FIELD]: current[SUPPLIER_ROSTER_PURCHASER_FIELD],
        [SUPPLIER_ROSTER_LEAD_TIME_FIELD]: current[SUPPLIER_ROSTER_LEAD_TIME_FIELD],
        [referenceIdFieldFor(category)]: current[referenceIdFieldFor(category)],
      }
    : { ...current }
  for (const [name, value] of Object.entries(unfolded)) {
    if (!isReferenceWritableField(name, category, mode) && !(mode === 'create' && name === referenceIdFieldFor(category))) continue
    next[name] = storedEditorValue(value, current[name], selectFields.has(name))
  }
  return applyDerivedReferenceFields(category, next)
}

function parseIncomingFields(fields: unknown) {
  try {
    return sanitizeEditorFields(fields)
  } catch (error) {
    if (error instanceof Error && error.message === 'reference_fields_invalid') fail('reference_fields_invalid', 400)
    throw error
  }
}

function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '23505')
}

function uniqueViolationCode(error: unknown, category: string) {
  const constraint = error && typeof error === 'object' && 'constraint' in error
    ? String((error as { constraint?: string }).constraint ?? '')
    : ''
  if (category === STONE_SHAPE_CATALOG_TABLE && constraint.includes('stone_shape_catalog_pair')) {
    return 'reference_shape_pair_duplicate'
  }
  return 'reference_business_id_duplicate'
}

function withCatalogSelectShape(category: string, fields: Record<string, unknown>) {
  const names = referenceSelectFieldNames(category)
  if (!names.length) return fields
  const next = { ...fields }
  for (const name of names) {
    const text = scalarReferenceValue(next[name])
    next[name] = text ? [text] : []
  }
  return next
}

async function rejectDuplicateSupplierName(client: Queryable, category: string, fields: Record<string, unknown>, currentId?: string, currentName?: string) {
  if (category !== SUPPLIER_ROSTER_TABLE) return
  const name = scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD])
  const purchaser = scalarReferenceValue(fields[SUPPLIER_ROSTER_PURCHASER_FIELD])
  if (!name) fail('reference_supplier_name_required', 400)
  if (!purchaser && !currentId) fail('reference_purchaser_required', 400)
  // Imported conflicts must remain editable so editors can correct or clear the buyer.
  if (currentId && currentName === name) return
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM reference_records
      WHERE category = $1
        AND BTRIM(COALESCE(payload #>> '{fields,${SUPPLIER_ROSTER_NAME_FIELD}}', '')) = $2
        AND ($3::uuid IS NULL OR id <> $3)
      UNION ALL
      SELECT i.source_roster_id AS id FROM supplier_identities i
      JOIN supplier_name_history h ON h.supplier_code = i.supplier_code
      WHERE h.name = $2 AND ($3::uuid IS NULL OR i.source_roster_id <> $3)
      LIMIT 1`,
    [category, name, currentId ?? null],
  )
  if (existing.rows[0]) fail('reference_supplier_name_duplicate', 409)
}

async function rejectDuplicateCatalogPair(client: Queryable, category: string, fields: Record<string, unknown>, currentId?: string) {
  if (category !== STONE_SHAPE_CATALOG_TABLE) return
  const material = scalarReferenceValue(fields['石头材质'])
  const shape = scalarReferenceValue(fields['石头形状'])
  if (!material || !shape) return
  const existing = await findStoneShapeCatalogByPair(client, material, shape)
  if (!existing) return
  if (!currentId) fail('reference_shape_pair_duplicate', 409)
  const owner = await client.query<{ id: string }>(
    `SELECT id FROM reference_records WHERE category = $1 AND business_id = $2 AND deleted_at IS NULL LIMIT 1`,
    [category, existing.businessId],
  )
  if (owner.rows[0]?.id && owner.rows[0].id !== currentId) fail('reference_shape_pair_duplicate', 409)
}

async function allocateBusinessId(client: PoolClient, category: string, fields: Record<string, unknown>) {
  const rule = referenceIdRuleFor(category)
  if (rule.withMaterial && !scalarReferenceValue(fields['金属材质'])) fail('reference_material_required', 400)
  assertStoneShapePairFields(category, fields)
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`reference-auto:${category}`])
  const result = await client.query<{ max_auto: number }>(
    `SELECT COALESCE(MAX(
        CASE
          WHEN COALESCE(payload #>> '{fields,自动编号}', '') ~ '^[0-9]+$'
            THEN (payload #>> '{fields,自动编号}')::int
          ELSE COALESCE(NULLIF(substring(COALESCE(business_id, '') FROM '\\d+$'), '')::int, 0)
        END
      ), 0)::int AS max_auto
       FROM reference_records
      WHERE category = $1`,
    [category],
  )
  let autoNumber = Number(result.rows[0]?.max_auto ?? 0) + 1
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const businessId = formatReferenceBusinessId(category, autoNumber, fields)
    const duplicate = await client.query(
      `SELECT 1 FROM reference_records WHERE category = $1 AND business_id = $2 AND deleted_at IS NULL LIMIT 1`,
      [category, businessId],
    )
    if (!duplicate.rowCount) return { autoNumber, businessId }
    autoNumber += 1
  }
  fail('reference_business_id_duplicate', 409)
}

function writesToFeishu(category: string) {
  return writesReferenceToFeishu(category)
}

export async function createReferenceDataRecord(
  pool: Pool,
  input: { category: string; fields: unknown; actor: ReferenceActor },
) {
  if (input.category === EXCHANGE_RATE_CATEGORY) return createExchangeRateWorkspaceRecord(pool, input)
  const category = requireCategory(input.category)
  const idField = referenceIdFieldFor(category)
  const incoming = unfoldReferenceDisplayFields(category, parseIncomingFields(input.fields))
  assertSupplierCodeUnchanged(category, incoming)
  delete incoming[idField]
  delete incoming['自动编号']
  const selectFields = await selectShapedFieldNames(pool, category, Object.keys(incoming))
  const fields = withCatalogSelectShape(category, mergeWritableFields(category, {}, incoming, 'create', selectFields))
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const allocated = await allocateBusinessId(client, category, fields)
    fields['自动编号'] = allocated.autoNumber
    fields[idField] = allocated.businessId
    await rejectDuplicateCatalogPair(client, category, fields)
    await rejectDuplicateSupplierName(client, category, fields)
    const payload = { source: {}, fields }
    const skipFeishuWrite = !writesToFeishu(category)
    const inserted = await client.query<ReferenceRecordRow>(
      `INSERT INTO reference_records (category, business_id, feishu_record_id, source_version, payload, sync_status, last_sync_error, synced_at, deleted_at, created_at, created_by_union_id, updated_at, updated_by_union_id)
       VALUES ($1, $2, NULL, 1, $3::jsonb, $5, NULL, now(), NULL, now(), $4, now(), $4)
       RETURNING ${REFERENCE_RECORD_COLUMNS}`,
      [category, allocated.businessId, JSON.stringify(payload), input.actor.unionId ?? null, skipFeishuWrite ? 'synced' : 'pending'],
    )
    const row = inserted.rows[0]!
    if (category === STONE_TABLE) await ensureStoneShapeCatalog(client, fields, input.actor.unionId)
    await enqueueReferenceWrite(client, row.id, input.actor, 'reference.create', {}, row.payload, { writeToFeishu: writesToFeishu(category) })
    const [record] = await overlayStoneListImages(client, category, [await toPublicRecordWithNames(client, row)], [row.payload])
    await client.query('COMMIT')
    return record!
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof ReferenceDataError) throw error
    if (isUniqueViolation(error)) fail(uniqueViolationCode(error, category), 409)
    throw error
  } finally {
    client.release()
  }
}

export async function updateReferenceDataRecord(
  pool: Pool,
  input: { category: string; id: string; fields: unknown; sourceVersion: number; actor: ReferenceActor },
) {
  const category = requireCategory(input.category)
  const incoming = unfoldReferenceDisplayFields(category, parseIncomingFields(input.fields))
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (category === SUPPLIER_ROSTER_TABLE) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`reference-auto:${category}`])
    }
    const current = await client.query<ReferenceRecordRow>(
      `SELECT ${REFERENCE_RECORD_COLUMNS}
         FROM reference_records
        WHERE id = $1 AND category = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [input.id, category],
    )
    const row = current.rows[0]
    if (!row) fail('reference_record_not_found', 404)
    if (Number(row.source_version) !== input.sourceVersion) fail('reference_version_conflict', 409)
    const source = payloadSource(row.payload)
    assertSupplierCodeUnchanged(category, incoming, source.fields)
    const selectFields = await selectShapedFieldNames(client, category, Object.keys(incoming))
    const fields = withCatalogSelectShape(category, mergeWritableFields(category, source.fields, incoming, 'update', selectFields))
    assertStoneShapePairFields(category, fields)
    await rejectDuplicateCatalogPair(client, category, fields, row.id)
    await rejectDuplicateSupplierName(client, category, fields, row.id, scalarReferenceValue(source.fields[SUPPLIER_ROSTER_NAME_FIELD]))
    const previousPayload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? row.payload as Record<string, unknown> : {}
    const payload = { ...previousPayload, source: { table_id: source.tableId, revision: source.revision }, fields }
    const skipFeishuWrite = !writesToFeishu(category)
    const updated = await client.query<ReferenceRecordRow>(
      `UPDATE reference_records
          SET payload = $3::jsonb,
              source_version = source_version + 1,
              sync_status = CASE WHEN $5 THEN sync_status ELSE 'pending' END,
              last_sync_error = CASE WHEN $5 THEN last_sync_error ELSE NULL END,
              updated_at = now(),
              updated_by_union_id = $4
        WHERE id = $1 AND source_version = $2
        RETURNING ${REFERENCE_RECORD_COLUMNS}`,
      [row.id, input.sourceVersion, JSON.stringify(payload), input.actor.unionId ?? null, skipFeishuWrite],
    )
    const next = updated.rows[0]
    if (!next) fail('reference_version_conflict', 409)
    if (category === STONE_TABLE) await ensureStoneShapeCatalog(client, fields, input.actor.unionId)
    await enqueueReferenceWrite(client, next.id, input.actor, 'reference.update', row.payload, next.payload, { writeToFeishu: writesToFeishu(category) })
    const [record] = await overlayStoneListImages(client, category, [await toPublicRecordWithNames(client, next)], [next.payload])
    await client.query('COMMIT')
    return record!
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof ReferenceDataError) throw error
    if (isUniqueViolation(error)) fail(uniqueViolationCode(error, category), 409)
    throw error
  } finally {
    client.release()
  }
}

export async function deleteReferenceDataRecord(
  pool: Pool,
  input: { category: string; id: string; actor: ReferenceActor },
) {
  const category = requireCategory(input.category)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const current = await client.query<{ id: string; payload: unknown }>(
      `SELECT id, payload FROM reference_records WHERE id = $1 AND category = $2 AND deleted_at IS NULL FOR UPDATE`,
      [input.id, category],
    )
    const row = current.rows[0]
    if (!row) fail('reference_record_not_found', 404)
    const skipFeishuWrite = !writesToFeishu(category)
    await client.query(
      `UPDATE reference_records
          SET deleted_at = now(),
              sync_status = CASE WHEN $3 THEN sync_status ELSE 'pending' END,
              last_sync_error = CASE WHEN $3 THEN last_sync_error ELSE NULL END,
              source_version = source_version + 1,
              updated_at = now(), updated_by_union_id = $2
        WHERE id = $1`,
      [row.id, input.actor.unionId ?? null, skipFeishuWrite],
    )
    await enqueueReferenceWrite(client, row.id, input.actor, 'reference.delete', row.payload, { deleted: true }, { writeToFeishu: writesToFeishu(category) })
    await client.query('COMMIT')
    return { id: row.id, deleted: true }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof ReferenceDataError) throw error
    throw error
  } finally {
    client.release()
  }
}
