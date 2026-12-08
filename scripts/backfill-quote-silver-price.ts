import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { isSilverMaterial } from '../shared/quote-calculation.js'
import { resolveQuotePricing } from '../api/src/quote-pricing-resolution.js'

type Payload = {
  fields?: Record<string, unknown>
  [key: string]: unknown
}

type CandidateRow = {
  id: string
  feishu_record_id: string | null
  business_id: string | null
  status: string
  version: string
  payload: Payload
  final_amount: string | null
  updated_at: string
  stored_silver: string
  silver_source: string | null
  calculation_version: string
  calculation_silver: string
  calculation_amount: string
  calculation_at: string
  copy_source_quote_id: string | null
  approved_at: string | null
}

type RelatedCounts = {
  id: string
  calculation_count: number
  latest_calculation_version: string | null
  latest_calculation_amount: string | null
  snapshot_count: number
  save_record_count: number
}

type Target = CandidateRow & {
  stored_num: number
  calculation_num: number
}

const action = 'quote.silver_price.backfill'
const reason = '按用户 2026-12-08 要求，更正审核通过报价的自动银价：详情原保存价与最近一次计价快照不一致。本次只回填银价，采购成本、金额、流程和业务版本不变。'
const args = process.argv.slice(2)
assert.ok(args.every((arg) => arg === '--apply'), 'Usage: tsx scripts/backfill-quote-silver-price.ts [--apply]')
const apply = args.includes('--apply')
const batchId = `quote-silver-price-backfill-${new Date().toISOString().replace(/\D/g, '').slice(0, 17)}`
const directory = path.resolve(process.env.QUOTE_SILVER_BACKFILL_DIR || path.join('data', 'maintenance', batchId))
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const numberText = (value: unknown) => String(value ?? '').replace(/,/g, '').trim()
const numeric = (value: unknown) => {
  const text = numberText(value)
  return text && Number.isFinite(Number(text)) ? Number(text) : null
}

function quoteFields(payload: Payload) {
  return payload.fields && typeof payload.fields === 'object' ? payload.fields : {}
}

function candidatesSql(lock: boolean) {
  return `
    WITH latest_calculation AS (
      SELECT DISTINCT ON (quote_id)
             quote_id, version, inputs, result_amount, created_at
        FROM quote_calculations
       ORDER BY quote_id, version DESC, created_at DESC, id DESC
    ),
    copy_source AS (
      SELECT DISTINCT ON (entity_id)
             entity_id, after_value->>'sourceQuoteId' AS source_quote_id
        FROM audit_logs
       WHERE entity_type = 'quote' AND action = 'quote.copy'
       ORDER BY entity_id, created_at DESC, id DESC
    ),
    approval AS (
      SELECT entity_id, max(created_at) AS approved_at
        FROM audit_logs
       WHERE entity_type = 'quote' AND action = 'quote.approve'
       GROUP BY entity_id
    )
    SELECT q.id::text,
           q.feishu_record_id,
           NULLIF(BTRIM(q.payload #>> '{fields,单据编号}'), '') AS business_id,
           q.status,
           q.version::text,
           q.payload,
           q.final_amount::text,
           q.updated_at::text,
           q.payload #>> '{fields,银价}' AS stored_silver,
           q.payload #>> '{fields,银价来源}' AS silver_source,
           lc.version::text AS calculation_version,
           lc.inputs #>> '{inputs,fields,银价}' AS calculation_silver,
           lc.result_amount::text AS calculation_amount,
           lc.created_at::text AS calculation_at,
           source.source_quote_id AS copy_source_quote_id,
           approved.approved_at::text
      FROM quotes q
      JOIN latest_calculation lc ON lc.quote_id = q.id
      LEFT JOIN copy_source source ON source.entity_id = q.id
      LEFT JOIN approval approved ON approved.entity_id = q.id
     WHERE q.deleted_at IS NULL
       AND q.status = 'approved'
       AND COALESCE(q.payload #>> '{fields,银价来源}', '') <> 'manual'
       AND NULLIF(BTRIM(q.payload #>> '{fields,银价}'), '') IS NOT NULL
       AND NULLIF(BTRIM(lc.inputs #>> '{inputs,fields,银价}'), '') IS NOT NULL
       AND regexp_replace(q.payload #>> '{fields,银价}', '[^0-9.-]', '', 'g') ~ '^-?[0-9]+(\\.[0-9]+)?$'
       AND regexp_replace(lc.inputs #>> '{inputs,fields,银价}', '[^0-9.-]', '', 'g') ~ '^-?[0-9]+(\\.[0-9]+)?$'
       AND (q.payload #>> '{fields,银价}')::numeric <> (lc.inputs #>> '{inputs,fields,银价}')::numeric
     ORDER BY q.id
     ${lock ? 'FOR UPDATE OF q' : ''}
  `
}

async function loadCandidates(db: Client, lock = false) {
  return (await db.query<CandidateRow>(candidatesSql(lock))).rows
}

function eligibleCandidates(rows: CandidateRow[]) {
  return rows.flatMap((row) => {
    if (!isSilverMaterial(String(quoteFields(row.payload).材质 ?? ''))) return []
    const storedNum = numeric(row.stored_silver)
    const calculationNum = numeric(row.calculation_silver)
    if (storedNum == null || calculationNum == null || storedNum === calculationNum) return []
    return [{ ...row, stored_num: storedNum, calculation_num: calculationNum } as Target]
  })
}

function validateTargets(targets: Target[]) {
  for (const target of targets) {
    assert.equal(target.status, 'approved', `${target.id}: not approved`)
    assert.ok(target.calculation_silver, `${target.id}: missing calculation silver`)
    assert.ok(target.calculation_amount, `${target.id}: missing calculation amount`)
    assert.ok(target.final_amount, `${target.id}: missing final amount`)
    assert.equal(
      numberText(target.final_amount),
      numberText(target.calculation_amount),
      `${target.id}: approved amount differs from latest calculation`,
    )
  }
}

function distribution(targets: Target[]) {
  const counts = new Map<string, number>()
  for (const target of targets) {
    const key = `${numberText(target.stored_silver)} -> ${numberText(target.calculation_silver)}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Object.fromEntries([...counts.entries()].sort(([left], [right]) => left.localeCompare(right)))
}

async function captureRelated(db: Client, ids: string[]) {
  if (!ids.length) return []
  return (await db.query<RelatedCounts>(`
    SELECT q.id::text,
           (SELECT count(*)::int FROM quote_calculations c WHERE c.quote_id = q.id) AS calculation_count,
           (SELECT c.version::text FROM quote_calculations c WHERE c.quote_id = q.id ORDER BY c.version DESC, c.created_at DESC, c.id DESC LIMIT 1) AS latest_calculation_version,
           (SELECT c.result_amount::text FROM quote_calculations c WHERE c.quote_id = q.id ORDER BY c.version DESC, c.created_at DESC, c.id DESC LIMIT 1) AS latest_calculation_amount,
           (SELECT count(*)::int FROM quote_snapshots s WHERE s.quote_id = q.id) AS snapshot_count,
           (SELECT count(*)::int FROM quote_save_records s WHERE s.quote_id = q.id) AS save_record_count
      FROM quotes q
     WHERE q.id = ANY($1::uuid[])
     ORDER BY q.id
  `, [ids])).rows
}

async function loadCurrent(db: Client, ids: string[]) {
  return (await db.query<{
    id: string
    status: string
    version: string
    payload: Payload
    final_amount: string | null
    updated_at: string
  }>(`
    SELECT id::text, status, version::text, payload, final_amount::text, updated_at::text
      FROM quotes
     WHERE id = ANY($1::uuid[])
     ORDER BY id
  `, [ids])).rows
}

function expectedPayload(target: Target) {
  const payload = structuredClone(target.payload) as Payload
  payload.fields = { ...quoteFields(payload), 银价: target.calculation_silver }
  return payload
}

async function applyTargets(db: Client, targets: Target[], backupSha256: string) {
  for (const target of targets) {
    const result = await db.query(`
      UPDATE quotes
         SET payload = jsonb_set(payload, '{fields,银价}', to_jsonb($2::text), true)
       WHERE id = $1
         AND version = $3::bigint
         AND status = 'approved'
         AND deleted_at IS NULL
         AND payload #>> '{fields,银价}' = $4
    `, [target.id, target.calculation_silver, target.version, target.stored_silver])
    assert.equal(result.rowCount, 1, `${target.id}: quote changed before backfill`)
    const beforeValue = {
      status: target.status,
      version: Number(target.version),
      silverPrice: target.stored_silver,
      silverPriceSource: target.silver_source,
      calculationVersion: Number(target.calculation_version),
      calculationSilverPrice: target.calculation_silver,
      calculationAmount: target.calculation_amount,
      finalAmount: target.final_amount,
      updatedAt: target.updated_at,
    }
    const afterValue = {
      status: target.status,
      version: Number(target.version),
      silverPrice: target.calculation_silver,
      previousSilverPrice: target.stored_silver,
      silverPriceSource: target.silver_source,
      calculationVersion: Number(target.calculation_version),
      calculationAmount: target.calculation_amount,
      finalAmount: target.final_amount,
      amountChanged: false,
      batchId,
      backupSha256,
      reason,
    }
    await db.query(`
      INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source)
      VALUES ($1, NULL, $2, 'quote', $3, $4, $5, 'maintenance')
    `, [randomUUID(), action, target.id, beforeValue, afterValue])
  }
}

async function verifyTargets(db: Client, targets: Target[], related: RelatedCounts[], backupSha256: string) {
  const currentRows = await loadCurrent(db, targets.map((target) => target.id))
  assert.equal(currentRows.length, targets.length, 'Target quote disappeared')
  const auditRows = (await db.query<{
    entity_id: string
    actor_id: string | null
    source: string
    before_value: Record<string, unknown>
    after_value: Record<string, unknown>
  }>(`
    SELECT entity_id::text, actor_id::text, source, before_value, after_value
      FROM audit_logs
     WHERE entity_type = 'quote'
       AND action = $1
       AND entity_id = ANY($2::uuid[])
       AND after_value->>'batchId' = $3
     ORDER BY entity_id
  `, [action, targets.map((target) => target.id), batchId])).rows
  assert.equal(auditRows.length, targets.length, 'Backfill audit count mismatch')
  for (const target of targets) {
    const current = currentRows.find((row) => row.id === target.id)
    assert.ok(current, `${target.id}: quote missing after backfill`)
    assert.equal(current.status, target.status)
    assert.equal(Number(current.version), Number(target.version))
    assert.equal(current.final_amount, target.final_amount)
    assert.equal(quoteFields(current.payload).银价, target.calculation_silver)
    assert.deepEqual(current.payload, expectedPayload(target), `${target.id}: payload changed beyond silver price`)

    const audit = auditRows.find((row) => row.entity_id === target.id)
    assert.ok(audit, `${target.id}: backfill audit missing`)
    assert.equal(audit.actor_id, null)
    assert.equal(audit.source, 'maintenance')
    assert.deepEqual(audit.before_value, {
      status: target.status,
      version: Number(target.version),
      silverPrice: target.stored_silver,
      silverPriceSource: target.silver_source,
      calculationVersion: Number(target.calculation_version),
      calculationSilverPrice: target.calculation_silver,
      calculationAmount: target.calculation_amount,
      finalAmount: target.final_amount,
      updatedAt: target.updated_at,
    })
    assert.deepEqual(audit.after_value, {
      status: target.status,
      version: Number(target.version),
      silverPrice: target.calculation_silver,
      previousSilverPrice: target.stored_silver,
      silverPriceSource: target.silver_source,
      calculationVersion: Number(target.calculation_version),
      calculationAmount: target.calculation_amount,
      finalAmount: target.final_amount,
      amountChanged: false,
      batchId,
      backupSha256,
      reason,
    })
  }
  assert.deepEqual(await captureRelated(db, targets.map((target) => target.id)), related, 'Calculations, snapshots or save records changed')
  const remaining = eligibleCandidates(await loadCandidates(db))
  assert.equal(remaining.length, 0, `Automatic silver price mismatch remains on ${remaining.length} quotes`)
  for (const target of targets) {
    const current = currentRows.find((row) => row.id === target.id)!
    const pricing = await resolveQuotePricing(db, {
      id: current.id,
      payload: current.payload,
      status: current.status,
      version: current.version,
    })
    assert.equal(Number(pricing.silverPrice), target.calculation_num, `${target.id}: detail silver price did not resolve to the corrected value`)
  }
}

async function verifyBaseline(db: Client, targets: Target[], related: RelatedCounts[]) {
  const currentRows = await loadCurrent(db, targets.map((target) => target.id))
  assert.equal(currentRows.length, targets.length, 'Target quote disappeared')
  for (const target of targets) {
    const current = currentRows.find((row) => row.id === target.id)
    assert.ok(current, `${target.id}: quote missing`)
    assert.equal(current.status, target.status)
    assert.equal(Number(current.version), Number(target.version))
    assert.equal(current.final_amount, target.final_amount)
    assert.deepEqual(current.payload, target.payload, `${target.id}: quote changed before backfill`)
  }
  assert.deepEqual(await captureRelated(db, targets.map((target) => target.id)), related)
  const audits = await db.query(`
    SELECT 1 FROM audit_logs
     WHERE entity_type = 'quote' AND action = $1 AND after_value->>'batchId' = $2
     LIMIT 1
  `, [action, batchId])
  assert.equal(audits.rowCount, 0, 'This batch has already been applied')
}

async function fileSha256(file: string) {
  return digest(await readFile(file, 'utf8'))
}

async function writeExclusive(file: string, value: string) {
  const handle = await open(file, 'wx')
  try {
    await handle.writeFile(value, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
}

const client = new Client({
  connectionString: process.env.DATABASE_URL,
  application_name: batchId,
  connectionTimeoutMillis: 5000,
})

try {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
  await client.connect()
  await client.query(apply ? 'BEGIN ISOLATION LEVEL READ COMMITTED' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  await client.query("SET LOCAL lock_timeout = '15s'")
  await client.query("SET LOCAL statement_timeout = '120s'")
  if (apply) await client.query("SELECT pg_advisory_xact_lock(hashtextextended('quote-silver-price-backfill', 0))")

  const scanRows = await loadCandidates(client, apply)
  const targets = eligibleCandidates(scanRows)
  const excludedNonSilver = scanRows.length - targets.length
  validateTargets(targets)
  const summary = {
    mode: apply ? 'apply' : 'dry-run',
    batchId,
    candidateCount: targets.length,
    copyCount: targets.filter((target) => target.copy_source_quote_id).length,
    nonCopyCount: targets.filter((target) => !target.copy_source_quote_id).length,
    reverseCount: targets.filter((target) => target.stored_num < target.calculation_num).length,
    excludedNonSilver,
    distribution: distribution(targets),
  }
  if (!apply) {
    await client.query('ROLLBACK')
    console.log(JSON.stringify(summary, null, 2))
    process.exitCode = 0
  } else if (!targets.length) {
    await client.query('ROLLBACK')
    console.log(JSON.stringify({ ...summary, alreadyComplete: true }, null, 2))
    process.exitCode = 0
  } else {
    const ids = targets.map((target) => target.id)
    const related = await captureRelated(client, ids)
    await verifyBaseline(client, targets, related)
    await mkdir(directory, { recursive: true })
    const backupPath = path.join(directory, 'before.json')
    const backup = JSON.stringify({
      schemaVersion: 1,
      batchId,
      createdAt: new Date().toISOString(),
      purpose: reason,
      action,
      summary,
      related,
      targets,
    }, null, 2)
    await writeExclusive(backupPath, backup)
    const backupSha256 = await fileSha256(backupPath)

    await client.query('SAVEPOINT silver_backfill_rehearsal')
    await applyTargets(client, targets, backupSha256)
    await verifyTargets(client, targets, related, backupSha256)
    await client.query('ROLLBACK TO SAVEPOINT silver_backfill_rehearsal')
    await verifyBaseline(client, targets, related)
    await writeFile(path.join(directory, 'rehearsal.json'), JSON.stringify({
      batchId,
      backupSha256,
      count: targets.length,
      rehearsalRolledBack: true,
      unchangedAfterRollback: true,
    }, null, 2), 'utf8')

    await applyTargets(client, targets, backupSha256)
    await verifyTargets(client, targets, related, backupSha256)
    await client.query('COMMIT')

    const independent = new Client({
      connectionString: process.env.DATABASE_URL,
      application_name: `${batchId}-verify`,
      connectionTimeoutMillis: 5000,
    })
    try {
      await independent.connect()
      await independent.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
      await verifyTargets(independent, targets, related, backupSha256)
      await independent.query('ROLLBACK')
    } finally {
      await independent.end()
    }

    const result = {
      ...summary,
      at: new Date().toISOString(),
      backupPath,
      backupSha256,
      rehearsalRolledBack: true,
      independentVerification: true,
      amountsUnchanged: true,
      versionsUnchanged: true,
      calculationsAndSnapshotsUnchanged: true,
      remainingAutomaticSilverMismatches: 0,
    }
    await writeFile(path.join(directory, 'applied.json'), JSON.stringify(result, null, 2), 'utf8')
    console.log(JSON.stringify(result, null, 2))
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  console.error(error instanceof Error ? error.message.slice(0, 1000) : 'Quote silver price backfill failed')
  process.exitCode = 1
} finally {
  await client.end().catch(() => undefined)
}
