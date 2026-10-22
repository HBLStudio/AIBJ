import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Pool } from 'pg'
import { loadLegacyImportActor } from '../api/src/legacy-import-audit.js'
import { LEGACY_LABOR_SOURCE_TABLE_ID, legacyLaborProductPatch, mapLegacyLabor, parseLegacyLaborRecord } from '../shared/legacy-labor-import.js'

const args = process.argv.slice(2)
let apply = false
let sourceFile = 'tmp/legacy-labor-records.ndjson'
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === '--apply') apply = true
  else if (args[index] === '--from-file' && args[index + 1] && !args[index + 1]!.startsWith('--')) sourceFile = args[++index]!
  else throw new Error('usage: tsx scripts/backfill-legacy-labor-products.ts [--from-file file.ndjson] [--apply]')
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const content = await readFile(sourceFile, 'utf8')
const sourceSha256 = createHash('sha256').update(content).digest('hex')
const source = new Map<string, Record<string, unknown>>()
for (const line of content.split(/\r?\n/).filter(line => line.trim())) {
  const record = parseLegacyLaborRecord(JSON.parse(line))
  if (!record) throw new Error('invalid_legacy_labor_source_record')
  if (source.has(record.recordId)) throw new Error('duplicate_legacy_labor_source_record')
  if (record.fields.状态 !== '已归档') source.set(record.recordId, mapLegacyLabor(record).fields)
}
if (!source.size) throw new Error('empty_legacy_labor_source')

type Row = {
  id: string
  production_quote_id: string
  legacy_labor_id: string
  payload: { fields?: Record<string, unknown> }
  snapshot: { fields?: Record<string, unknown> }
  production_invariant: unknown
  labor_invariant: unknown
  version: string
}
const select = `SELECT l.id, l.production_quote_id, l.legacy_labor_id, pq.payload, l.snapshot, l.version::text,
  to_jsonb(pq) - ARRAY['payload', 'updated_at'] AS production_invariant,
  to_jsonb(l) - ARRAY['snapshot', 'updated_at', 'version'] AS labor_invariant
  FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
  WHERE l.legacy_labor_id = ANY($1::text[]) AND l.deleted_at IS NULL AND pq.deleted_at IS NULL
    AND pq.source_table_id = $2 AND pq.payload #>> '{source,origin}' = 'legacy_labor_import'
    AND COALESCE(pq.feishu_record_id, '') = '' AND COALESCE(l.feishu_record_id, '') = ''
  ORDER BY l.id`
const values = [[...source.keys()], LEGACY_LABOR_SOURCE_TABLE_ID]
const productKeys = ['SKU', '材质', '款式']
const productValues = (fields: Record<string, unknown>) => Object.fromEntries(productKeys.map(key => [key, fields[key] ?? null]))
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 })
const client = await pool.connect()
try {
  await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY')
  await client.query("SET LOCAL lock_timeout = '5s'")
  await client.query("SET LOCAL statement_timeout = '30s'")
  const actor = apply ? await loadLegacyImportActor(client) : null
  const before = (await client.query<Row>(`${select}${apply ? ' FOR UPDATE OF pq, l' : ''}`, values)).rows
  assert.equal(before.length, source.size, 'source_records_must_all_match_local_imports')
  assert.equal(new Set(before.map(row => row.legacy_labor_id)).size, source.size, 'ambiguous_local_legacy_labor_ids')
  const counts = { SKU: 0, 材质: 0, 款式: 0 }
  const expected = new Map<string, { payload: Row['payload']; snapshot: Row['snapshot']; changed: boolean }>()
  let updatedRecords = 0
  for (const row of before) {
    const fields = row.payload.fields ?? {}
    const snapshotFields = row.snapshot.fields ?? {}
    const patch = legacyLaborProductPatch(fields, source.get(row.legacy_labor_id)!)
    const snapshotPatch = legacyLaborProductPatch(snapshotFields, { ...fields, ...patch })
    const changed = Object.keys(patch).length > 0 || Object.keys(snapshotPatch).length > 0
    const payload = { ...row.payload, fields: { ...fields, ...patch } }
    const snapshot = { ...row.snapshot, fields: { ...snapshotFields, ...snapshotPatch } }
    expected.set(row.id, { payload: changed ? payload : row.payload, snapshot: changed ? snapshot : row.snapshot, changed })
    for (const key of productKeys) if (patch[key]) counts[key as keyof typeof counts] += 1
    if (!changed) continue
    updatedRecords += 1
    if (!apply) continue
    await client.query('UPDATE production_quotes SET payload = $2::jsonb WHERE id = $1', [row.production_quote_id, JSON.stringify(payload)])
    await client.query('UPDATE labor_fee_confirmations SET snapshot = $2::jsonb, version = version + 1 WHERE id = $1', [row.id, JSON.stringify(snapshot)])
    await client.query(
      `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, $2, 'labor.legacy_product_backfill', 'labor_fee_confirmation', $3, $4::jsonb, $5::jsonb, 'admin_script')`,
      [randomUUID(), actor!.id, row.id,
        JSON.stringify({ fields: productValues(fields), snapshotFields: productValues(snapshotFields) }),
        JSON.stringify({ legacyRecordId: row.legacy_labor_id, fields: productValues(payload.fields), snapshotFields: productValues(snapshot.fields), sourceFile, sourceSha256 })],
    )
  }
  if (apply) {
    const after = (await client.query<Row>(select, values)).rows
    assert.equal(after.length, before.length)
    for (let index = 0; index < before.length; index += 1) {
      const old = before[index]!
      const next = after[index]!
      const plan = expected.get(old.id)!
      assert.equal(next.id, old.id)
      assert.deepEqual(next.payload, plan.payload)
      assert.deepEqual(next.snapshot, plan.snapshot)
      assert.deepEqual(next.production_invariant, old.production_invariant, 'production_non_product_fields_changed')
      assert.deepEqual(next.labor_invariant, old.labor_invariant, 'labor_non_product_fields_changed')
      assert.equal(BigInt(next.version), BigInt(old.version) + (plan.changed ? 1n : 0n))
      assert.deepEqual(legacyLaborProductPatch(next.payload.fields ?? {}, source.get(old.legacy_labor_id)!), {}, 'product_backfill_not_idempotent')
    }
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK')
  console.info(JSON.stringify({ apply, sourceCount: source.size, matchedRecords: before.length, updatedRecords, filledFields: counts, feishuWrites: 0, notifications: 0, verified: apply }, null, 2))
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  throw error
} finally {
  client.release()
  await pool.end()
}
