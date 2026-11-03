import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Client } from 'pg'
import ExcelJS from 'exceljs'
import { loadSupplierDuplicates } from '../api/src/supplier-roster-duplicates.js'

const source = process.argv[2], backup = process.argv[3]
if (!source || !backup) throw new Error('Usage: tsx scripts/verify-supplier-overwrite-result.ts <source.xlsx> <before.json>')
const client = new Client({ connectionString: process.env.DATABASE_URL, application_name: 'supplier-overwrite-readonly-verification' })
const workbook = new ExcelJS.Workbook()
await workbook.xlsx.readFile(source)
const before = JSON.parse(await readFile(backup, 'utf8'))
await client.connect()
try {
  await client.query('BEGIN READ ONLY')
  const people = await client.query('SELECT name, feishu_union_id FROM users WHERE is_active = true')
  const unionIds = new Map(people.rows.map((row) => [row.name, row.feishu_union_id]))
  const expected: string[] = []
  workbook.worksheets[0]!.eachRow((row, index) => {
    if (index === 1) return
    const supplier = String(row.getCell(1).value ?? '').trim(), purchaser = String(row.getCell(2).value ?? '').trim()
    if (supplier || purchaser) { assert.ok(unionIds.get(purchaser)); expected.push(JSON.stringify([supplier, unionIds.get(purchaser)])) }
  })
  const active = await client.query("SELECT id, payload FROM reference_records WHERE category='供应商花名册' AND deleted_at IS NULL")
  assert.deepEqual(active.rows.map((row) => JSON.stringify([row.payload.fields.供应商名称, row.payload.fields.采购员])).sort(), expected.sort())
  const counts = await client.query(`SELECT COUNT(*)::int AS rows, COUNT(DISTINCT payload #>> '{fields,供应商名称}')::int AS names,
    COUNT(*) FILTER(WHERE NULLIF(BTRIM(payload #>> '{fields,采购员}'),'') IS NULL)::int AS empty
    FROM reference_records WHERE category='供应商花名册' AND deleted_at IS NULL`)
  const invalidBuyer = await client.query(`SELECT COUNT(*)::int AS n FROM reference_records r LEFT JOIN users u
    ON u.feishu_union_id=r.payload #>> '{fields,采购员}' WHERE r.category='供应商花名册' AND r.deleted_at IS NULL AND (u.id IS NULL OR u.is_active=false)`)
  assert.equal(invalidBuyer.rows[0].n, 0)
  const checks = [
    ['production_orders', 'productionOrders'],
    ['production_quotes', 'productionQuotes'],
    ['supplier_contracts', 'supplierContracts'],
  ] as const
  const unchanged = (old: Record<string, unknown>, current: Record<string, unknown>, excluded: string[]) => {
    for (const key of Object.keys(old)) if (!excluded.includes(key)) assert.deepEqual(current[key], old[key], `unrelated field changed: ${key}`)
    for (const [key, value] of Object.entries((old.payload as Record<string, unknown>) ?? {})) {
      if (!['fields', 'purchaserUnionId', 'purchaserName'].includes(key)) assert.deepEqual((current.payload as Record<string, unknown>)[key], value)
    }
    for (const field of Object.keys((old.payload as { fields?: object })?.fields ?? {})) {
      if (field !== '采购员') assert.deepEqual((current.payload as { fields: Record<string, unknown> }).fields[field], (old.payload as { fields: Record<string, unknown> }).fields[field])
    }
  }
  for (const [table, key] of checks) {
    const originals = before[key] as Record<string, unknown>[]
    if (!originals.length) continue
    const current = await client.query(`SELECT * FROM ${table} WHERE id=ANY($1::uuid[])`, [originals.map((row) => row.id)])
    const byId = new Map(current.rows.map((row) => [row.id, JSON.parse(JSON.stringify(row))]))
    for (const old of originals) unchanged(old, byId.get(old.id), table === 'production_orders' ? ['payload', 'updated_at'] : ['payload', 'purchaser_union_id', 'owner_id', 'version', 'updated_at'])
  }
  const laborBefore = before.laborFeeConfirmations as Record<string, unknown>[]
  if (laborBefore.length) {
    const laborNow = await client.query('SELECT * FROM labor_fee_confirmations WHERE id=ANY($1::uuid[])', [laborBefore.map((row) => row.id)])
    const byId = new Map(laborNow.rows.map((row) => [row.id, JSON.parse(JSON.stringify(row))]))
    for (const old of laborBefore) {
      const current = byId.get(old.id)
      unchanged(old, current, ['snapshot', 'updated_at'])
      const previous = old.snapshot as { fields: Record<string, unknown> }
      for (const [field, value] of Object.entries(previous.fields ?? {})) if (field !== '采购员') assert.deepEqual(current.snapshot.fields[field], value)
    }
  }
  const inconsistent = await client.query(`WITH assignments AS (
    SELECT BTRIM(payload #>> '{fields,供应商名称}') AS supplier, MIN(payload #>> '{fields,采购员}') AS purchaser
      FROM reference_records WHERE category='供应商花名册' AND deleted_at IS NULL
      GROUP BY 1 HAVING COUNT(DISTINCT payload #>> '{fields,采购员}')=1
  ) SELECT 'production_orders' AS kind, COUNT(*)::int AS n FROM production_orders po JOIN assignments a ON a.supplier=BTRIM(po.payload->>'supplier')
     WHERE po.deleted_at IS NULL AND po.payload->>'purchaserUnionId' IS DISTINCT FROM a.purchaser
    UNION ALL SELECT 'production_quotes', COUNT(*)::int FROM production_quotes pq JOIN assignments a ON a.supplier=BTRIM(pq.supplier_name)
     WHERE pq.deleted_at IS NULL AND pq.purchaser_union_id IS DISTINCT FROM a.purchaser
    UNION ALL SELECT 'supplier_contracts', COUNT(*)::int FROM supplier_contracts c JOIN assignments a ON a.supplier=BTRIM(c.supplier_name)
      JOIN users u ON u.feishu_union_id=a.purchaser WHERE c.deleted_at IS NULL AND c.owner_id IS DISTINCT FROM u.id
    UNION ALL SELECT 'labor_fee_confirmations', COUNT(*)::int FROM labor_fee_confirmations l
      JOIN production_quotes pq ON pq.id=l.production_quote_id JOIN assignments a ON a.supplier=BTRIM(pq.supplier_name)
      WHERE l.deleted_at IS NULL AND pq.deleted_at IS NULL AND l.snapshot #>> '{fields,采购员,0,id}' IS DISTINCT FROM a.purchaser`)
  assert.ok(inconsistent.rows.every((row) => row.n === 0), JSON.stringify(inconsistent.rows))
  const notice = await client.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER(WHERE feishu_status='sent' AND feishu_message_id IS NOT NULL)::int AS sent
    FROM notifications WHERE dedupe_key='supplier-roster-duplicates:2026-11-03'`)
  assert.equal(notice.rows[0].total, notice.rows[0].sent)
  const paused = await client.query("SELECT value->>'paused' AS paused FROM system_settings WHERE key='supplier_roster_sync_pause'")
  assert.equal(paused.rows[0].paused, 'true')
  const eligible = await client.query(`SELECT COUNT(*)::int AS n FROM jobs WHERE job_type='feishu.reference.write' AND status IN ('pending','retrying','running')
    AND available_at <> 'infinity'::timestamptz AND EXISTS(SELECT 1 FROM reference_records r WHERE r.id::text=jobs.payload->>'referenceId' AND r.category='供应商花名册')`)
  assert.equal(eligible.rows[0].n, 0)
  const editors = await client.query(`SELECT u.name FROM notifications n JOIN users u ON u.feishu_union_id=n.recipient_union_id
    WHERE n.dedupe_key='supplier-roster-duplicates:2026-11-03' ORDER BY u.name`)
  console.log(JSON.stringify({ verified: true, ...counts.rows[0], invalidBuyers: invalidBuyer.rows[0].n, dependentMismatches: inconsistent.rows,
    duplicates: await loadSupplierDuplicates(client as never), notifications: notice.rows[0], editors: editors.rows.map((row) => row.name), paused: true, eligibleRosterWrites: eligible.rows[0].n }))
  await client.query('COMMIT')
} finally { await client.query('ROLLBACK').catch(() => undefined); await client.end() }
