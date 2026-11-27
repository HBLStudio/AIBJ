import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { applyDerivedReferenceFields, referencePayloadFields } from '../../shared/reference-data-fields.js'
import { enqueueJob } from './job-enqueue.js'

export type SupplierSourceRow = { rowNumber: number; supplierCode?: string; supplierName: string; purchaser: string }
type StoredRow = { id: string; business_id: string | null; supplier_code: string | null; source_version: number; payload: Record<string, unknown>; deleted_at: string | null; created_at?: string }
type Person = { name: string; union_id: string; is_active: boolean }

export function resolveSupplierOverwrite(rows: SupplierSourceRow[], users: Person[]) {
  if (!rows.length) throw new Error('supplier_overwrite_empty_refused')
  return rows.map((row) => {
    const supplierName = row.supplierName.trim(), purchaser = row.purchaser.trim()
    const supplierCode = row.supplierCode?.trim() || undefined
    if (!supplierName || !purchaser || !Number.isSafeInteger(row.rowNumber) || row.rowNumber < 2 || (supplierCode && !/^SUP-\d{5,}$/.test(supplierCode))) throw new Error(`supplier_overwrite_invalid_row:${row.rowNumber}`)
    const people = users.filter((user) => user.name.trim() === purchaser && user.is_active && user.union_id)
    if (people.length !== 1) throw new Error(`supplier_overwrite_person_not_unique:${row.rowNumber}:${purchaser}`)
    return { ...row, supplierCode, supplierName, purchaser, unionId: people[0]!.union_id }
  })
}

/** Duplicate input names may preserve existing separate identities, but cannot introduce a new collision. */
export function assertSupplierOverwriteNames(rows: SupplierSourceRow[], current: readonly { supplier_code: string | null; payload: Record<string, unknown> }[]) {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.supplierName, (counts.get(row.supplierName) ?? 0) + 1)
  for (const row of rows) {
    if ((counts.get(row.supplierName) ?? 0) < 2) continue
    const existing = row.supplierCode ? current.find(item => item.supplier_code === row.supplierCode) : null
    const currentName = String(referencePayloadFields(existing?.payload ?? {})['供应商名称'] ?? '').trim()
    if (!existing || currentName !== row.supplierName) throw new Error(`supplier_overwrite_new_duplicate_name:${row.rowNumber}:${row.supplierName}`)
  }
}

/** Snapshot must be saved by the caller before the transaction is allowed to write. */
export async function overwriteSupplierRoster(pool: Pool, rows: SupplierSourceRow[], options: {
  sourceFile: string; sourceSha256: string; saveBackup: (snapshot: unknown) => Promise<void>
}) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL lock_timeout = '10s'")
    await client.query("SET LOCAL statement_timeout = '120s'")
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['supplier-roster-full-sync'])
    await client.query('LOCK TABLE reference_records IN SHARE ROW EXCLUSIVE MODE')
    const paused = await client.query("SELECT value->>'paused' AS paused FROM system_settings WHERE key = 'supplier_roster_sync_pause' FOR SHARE")
    if (paused.rows[0]?.paused !== 'true') throw new Error('supplier_overwrite_requires_sync_paused')
    const guard = await client.query("SELECT POSITION('supplier_roster_batch' IN pg_get_functiondef('propagate_supplier_roster_purchaser()'::regprocedure)) > 0 AS installed")
    if (!guard.rows[0]?.installed) throw new Error('supplier_overwrite_batch_migration_required')
    await client.query("SET LOCAL aibj.supplier_roster_batch = 'true'")
    const people = await client.query<Person>('SELECT name, feishu_union_id AS union_id, is_active FROM users WHERE feishu_union_id IS NOT NULL FOR SHARE')
    const source = resolveSupplierOverwrite(rows, people.rows)
    const existing = await client.query<StoredRow>(
      `SELECT id, business_id, supplier_code, source_version, payload, deleted_at, created_at FROM reference_records
        WHERE category = $1 ORDER BY created_at, id FOR UPDATE`, [SUPPLIER_ROSTER_TABLE])

    // Validate every identity before backup or any mutation. Missing codes are create-only and cannot
    // silently bind a reused/retired name to an existing entity.
    const byCode = new Map(existing.rows.filter(row => row.supplier_code).map(row => [row.supplier_code!, row]))
    const identities = await client.query<{ supplier_code: string; supplier_name: string }>(
      `SELECT i.supplier_code, r.payload #>> '{fields,供应商名称}' AS supplier_name
         FROM supplier_identities i JOIN reference_records r ON r.id = i.source_roster_id
        WHERE r.category = $1`, [SUPPLIER_ROSTER_TABLE])
    const history = await client.query<{ supplier_code: string; name: string }>('SELECT supplier_code, name FROM supplier_name_history')
    const namesByCode = new Map<string, Set<string>>()
    for (const item of [...identities.rows.map(r => ({ supplier_code: r.supplier_code, name: r.supplier_name })), ...history.rows]) {
      if (!item.name) continue
      const set = namesByCode.get(item.supplier_code) ?? new Set<string>()
      set.add(item.name.trim()); namesByCode.set(item.supplier_code, set)
    }
    assertSupplierOverwriteNames(source, existing.rows)
    const submittedCodes = new Set<string>()
    const inputNames = new Set<string>()
    for (const row of source) {
      if (row.supplierCode) {
        if (submittedCodes.has(row.supplierCode)) throw new Error(`supplier_overwrite_duplicate_code:${row.rowNumber}:${row.supplierCode}`)
        submittedCodes.add(row.supplierCode)
        const current = byCode.get(row.supplierCode)
        if (!current) throw new Error(`supplier_overwrite_code_not_found:${row.rowNumber}:${row.supplierCode}`)
        if (current.deleted_at) throw new Error(`supplier_overwrite_code_inactive:${row.rowNumber}:${row.supplierCode}`)
        const currentName = String((referencePayloadFields(current.payload)['供应商名称'] ?? '')).trim()
        const conflictingCodes = currentName === row.supplierName ? [] : [...namesByCode].filter(([code, names]) => code !== row.supplierCode && names.has(row.supplierName))
        if (conflictingCodes.length) throw new Error(`supplier_overwrite_name_ambiguous:${row.rowNumber}:${row.supplierName}`)
      } else {
        if (inputNames.has(row.supplierName)) throw new Error(`supplier_overwrite_code_required_for_duplicate_name:${row.rowNumber}:${row.supplierName}`)
        inputNames.add(row.supplierName)
        const colliding = [...namesByCode].filter(([, names]) => names.has(row.supplierName))
        if (colliding.length) throw new Error(`supplier_overwrite_code_required_for_existing_name:${row.rowNumber}:${row.supplierName}`)
        if (source.some(other => other !== row && other.supplierName === row.supplierName)) throw new Error(`supplier_overwrite_code_required_for_duplicate_name:${row.rowNumber}:${row.supplierName}`)
      }
    }
    const sourceCodes = new Set(source.flatMap(row => row.supplierCode ? [row.supplierCode] : []))
    const sourceNames = [...new Set(source.map(row => row.supplierName))]
    const sourceCodeList = [...sourceCodes]
    const orders = await client.query("SELECT * FROM production_orders WHERE deleted_at IS NULL AND (supplier_code = ANY($1::text[]) OR BTRIM(payload->>'supplier') = ANY($2::text[]))", [sourceCodeList, sourceNames])
    const quotes = await client.query('SELECT * FROM production_quotes WHERE deleted_at IS NULL AND (supplier_code = ANY($1::text[]) OR BTRIM(supplier_name) = ANY($2::text[]))', [sourceCodeList, sourceNames])
    const contracts = await client.query('SELECT * FROM supplier_contracts WHERE deleted_at IS NULL AND (supplier_code = ANY($1::text[]) OR BTRIM(supplier_name) = ANY($2::text[]))', [sourceCodeList, sourceNames])
    const labor = await client.query(`SELECT l.* FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
      WHERE l.deleted_at IS NULL AND pq.deleted_at IS NULL AND (pq.supplier_code = ANY($1::text[]) OR BTRIM(pq.supplier_name) = ANY($2::text[]))`, [sourceCodeList, sourceNames])
    await options.saveBackup({ savedAt: new Date().toISOString(), sourceSha256: options.sourceSha256, records: existing.rows,
      productionOrders: orders.rows, productionQuotes: quotes.rows, supplierContracts: contracts.rows, laborFeeConfirmations: labor.rows })
    const active = existing.rows.filter(row => !row.deleted_at)
    if (active.some(row => !row.supplier_code)) throw new Error('supplier_overwrite_identity_migration_required')
    const unmatched = new Set(active.map(row => row.id))
    let nextId = existing.rows.reduce((max, row) => Math.max(max, /^\d+$/.test(row.business_id ?? '') ? Number(row.business_id) : 0), 0) + 1
    if (!Number.isSafeInteger(nextId)) throw new Error('supplier_business_id_overflow')
    let inserted = 0, updated = 0, unchanged = 0, deleted = 0
    const changedCodes = new Set<string>()
    const savedCodes = new Map<typeof source[number], string>()
    const change = async (id: string, before: unknown, after: unknown, action: string, version: number) => {
      await client.query(`INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source)
        VALUES ($1, 'reference_record', $2, $3::jsonb, $4::jsonb, 'excel_overwrite')`, [action, id, JSON.stringify(before ?? {}), JSON.stringify(after ?? {})])
      const outbox = await client.query<{ id: string }>(`INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
        VALUES ('feishu.reference.write', 'reference_record', $1, $2, $3) RETURNING id`,
      [id, { referenceId: id }, `supplier-overwrite:${options.sourceSha256}:${id}:${version}`])
      await enqueueJob(client, 'feishu.reference.write', { referenceId: id, outboxId: outbox.rows[0]!.id })
    }
    for (const row of source) {
      const current = row.supplierCode ? byCode.get(row.supplierCode)! : undefined
      const businessId = current?.business_id ?? String(nextId++)
      const previous = current?.payload ?? {}
      const fields = applyDerivedReferenceFields(SUPPLIER_ROSTER_TABLE, {
        ...referencePayloadFields(previous), 序号: businessId, 供应商名称: row.supplierName, 采购员: row.unionId,
      })
      const payload = { ...previous, fields }
      if (current) {
        unmatched.delete(current.id)
        if (JSON.stringify(previous) === JSON.stringify(payload)) { unchanged++; continue }
        await client.query(`UPDATE reference_records SET business_id = $2, payload = $3, source_version = source_version + 1,
          sync_status = 'pending', last_sync_error = NULL, updated_at = now(), updated_by_union_id = NULL WHERE id = $1`,
        [current.id, businessId, JSON.stringify(payload)])
        await change(current.id, previous, payload, 'reference.update', Number(current.source_version) + 1)
        if (current.supplier_code) changedCodes.add(current.supplier_code)
        updated++
      } else {
        const result = await client.query<{ id: string; supplier_code: string; payload: Record<string, unknown> }>(`INSERT INTO reference_records
          (category, business_id, source_version, payload, sync_status) VALUES ($1, $2, 1, $3, 'pending') RETURNING id, supplier_code, payload`,
        [SUPPLIER_ROSTER_TABLE, businessId, JSON.stringify(payload)])
        await change(result.rows[0]!.id, null, result.rows[0]!.payload, 'reference.create', 1)
        if (result.rows[0]!.supplier_code) {
          changedCodes.add(result.rows[0]!.supplier_code)
          savedCodes.set(row, result.rows[0]!.supplier_code)
        }
        inserted++
      }
    }
    // Full overwrite may retire omitted active rows, but never deletes their permanent identity/history.
    for (const id of unmatched) {
      const previous = active.find(row => row.id === id)!
      await client.query(`UPDATE reference_records SET deleted_at = now(), updated_at = now(), source_version = source_version + 1,
        sync_status = 'pending', last_sync_error = NULL, updated_by_union_id = NULL WHERE id = $1`, [id])
      await change(id, previous.payload, { ...previous.payload, deleted: true }, 'reference.delete', Number(previous.source_version) + 1)
      deleted++
    }
    const actual = await client.query<{ supplier_code: string; name: string; union_id: string }>(`SELECT supplier_code, BTRIM(payload #>> '{fields,供应商名称}') AS name,
      BTRIM(payload #>> '{fields,采购员}') AS union_id FROM reference_records WHERE category = $1 AND deleted_at IS NULL`, [SUPPLIER_ROSTER_TABLE])
    const persistedSource = new Map<string, string>()
    for (const row of source) {
      const code = row.supplierCode ?? savedCodes.get(row)
      if (!code) throw new Error(`supplier_overwrite_code_not_assigned:${row.rowNumber}`)
      persistedSource.set(code, `${row.supplierName}\u0000${row.unionId}`)
    }
    const signature = (pairs: string[][]) => createHash('sha256').update(JSON.stringify(pairs.map(pair => JSON.stringify(pair)).sort())).digest('hex')
    if (signature(actual.rows.map(row => [row.supplier_code ?? '', row.name, row.union_id])) !== signature([...persistedSource].map(([code, pair]) => [code, ...pair.split('\u0000')]))) throw new Error('supplier_overwrite_verification_failed')
    if (changedCodes.size) {
      const codes = [...changedCodes]
      await client.query('UPDATE production_orders SET payload = payload WHERE deleted_at IS NULL AND supplier_code = ANY($1::text[])', [codes])
      await client.query('UPDATE production_quotes SET purchaser_union_id = purchaser_union_id WHERE deleted_at IS NULL AND supplier_code = ANY($1::text[])', [codes])
      await client.query('UPDATE supplier_contracts SET payload = payload, version = version + 1 WHERE deleted_at IS NULL AND supplier_code = ANY($1::text[])', [codes])
      await client.query(`UPDATE labor_fee_confirmations l SET snapshot = l.snapshot FROM production_quotes pq
        WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL AND pq.deleted_at IS NULL AND pq.supplier_code = ANY($1::text[])`, [codes])
    }
    await client.query("SELECT pg_notify('aibj_quote_updated', $1)", [JSON.stringify({ recordId: 'supplier-roster', tableId: '', action: 'supplier_roster_changed' })])
    await client.query(`INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source)
      VALUES ('supplier.roster.overwrite', 'reference_record', gen_random_uuid(), $1, $2, 'excel_overwrite')`,
    [{ count: active.length }, { count: source.length, inserted, updated, unchanged, deleted, sourceFile: options.sourceFile, sourceSha256: options.sourceSha256 }])
    await client.query('COMMIT')
    return { count: source.length, names: new Set(source.map(row => row.supplierName)).size, inserted, updated, unchanged, deleted }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}
