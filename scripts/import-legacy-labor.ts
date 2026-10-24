import '../shared/load-env.js'
import crypto from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Pool, type PoolClient } from 'pg'
import { formatLegacyLaborComment, LEGACY_LABOR_COMMENT_SOURCE_KEY, LEGACY_LABOR_SOURCE_BASE_TOKEN, LEGACY_LABOR_SOURCE_TABLE_ID, mapLegacyLabor, parseLegacyLaborRecord, type LegacyLaborMapped } from '../shared/legacy-labor-import.js'
import { loadLegacyImportActor } from '../api/src/legacy-import-audit.js'

const usage = 'usage: npm.cmd run db:import-legacy-labor -- [--from-file tmp/legacy-labor-records.ndjson] [--apply]'

function optionValue(args: string[], option: string) {
  const index = args.indexOf(option)
  if (index < 0) return 'tmp/legacy-labor-records.ndjson'
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${option}_value_required; ${usage}`)
  return value
}

function parseSourceTimestamp(value: string | null) {
  if (!value) return null
  const numeric = Number(value)
  if (Number.isFinite(numeric)) {
    const date = new Date(numeric < 1e12 ? numeric * 1000 : numeric)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function readRecords(content: string) {
  const records = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).flatMap((line) => {
    try { return [parseLegacyLaborRecord(JSON.parse(line))].filter(Boolean) } catch { return [] }
  })
  const unique = new Map(records.map((record) => [record!.recordId, record!]))
  return [...unique.values()]
}

type LocalUser = { id: string; name: string; feishu_union_id: string; is_active: boolean }
type LocalQuote = { id: string; feishu_record_id: string | null; legacy_id: string | null }

function quoteMap(rows: LocalQuote[]) {
  const result = new Map<string, LocalQuote>()
  for (const row of rows) {
    for (const key of [row.feishu_record_id, row.legacy_id]) {
      const normalized = key?.trim()
      if (normalized && !result.has(normalized)) result.set(normalized, row)
    }
  }
  return result
}

function userMap(rows: LocalUser[]) {
  const result = new Map<string, LocalUser[]>()
  for (const row of rows) result.set(row.name.trim(), [...(result.get(row.name.trim()) ?? []), row])
  return result
}

async function insertOne(client: PoolClient, item: LegacyLaborMapped, quote: LocalQuote | undefined, user: LocalUser | undefined, importer: { id: string; name: string; unionId: string }) {
  const productionQuoteId = crypto.randomUUID()
  const sourceToken = `${LEGACY_LABOR_SOURCE_BASE_TOKEN}:${item.recordId}`
  const createdAt = parseSourceTimestamp(item.createdAt)
  const fields = item.fields
  const payload = {
    source: { origin: 'legacy_labor_import', legacy_record_id: item.recordId, source_base_token: LEGACY_LABOR_SOURCE_BASE_TOKEN, source_table_id: LEGACY_LABOR_SOURCE_TABLE_ID },
    fields,
  }
  await client.query(
    `INSERT INTO production_quotes
      (id, source_base_token, source_table_id, feishu_record_id, production_record_id, status, labor_type, labor_status,
       contract_status, effective_quoter_union_id, supplier_name, final_amount, payload, sync_status, created_at, updated_at)
     VALUES ($1, $2, $3, '', NULL, $4, $5, $4, $6, $7, $8, $9, $10, 'synced', COALESCE($11::timestamptz, now()), COALESCE($11::timestamptz, now()))`,
    [productionQuoteId, sourceToken, LEGACY_LABOR_SOURCE_TABLE_ID, item.status, item.laborType, item.contractStatus, user?.feishu_union_id ?? null, item.supplierName, item.finalPrice, JSON.stringify(payload), createdAt],
  )
  const labor = await client.query<{ id: string }>(
    `INSERT INTO labor_fee_confirmations
      (production_quote_id, quote_id, status, owner_id, final_amount, final_price, final_plate_fee, snapshot, sync_status, legacy_labor_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5, $6, $7, 'synced', $8, COALESCE($9::timestamptz, now()), COALESCE($9::timestamptz, now()))
     RETURNING id`,
    [productionQuoteId, quote?.id ?? null, item.status, user?.id ?? null, item.finalPrice, item.finalPlateFee, JSON.stringify({ fields }), item.recordId, createdAt],
  )
  await client.query('INSERT INTO labor_detail_sets (labor_fee_confirmation_id, rows) VALUES ($1, $2)', [labor.rows[0]!.id, JSON.stringify([])])
  if (item.status === '审核通过') {
    await client.query(
      `INSERT INTO supplier_contracts
        (production_quote_id, status, supplier_name, final_amount, payload, sync_status)
       VALUES ($1, $2, $3, $4, $5, 'synced')
       ON CONFLICT (production_quote_id) WHERE production_quote_id IS NOT NULL AND deleted_at IS NULL DO NOTHING`,
      [productionQuoteId, item.contractStatus, item.supplierName ?? '', item.finalPrice, JSON.stringify({ ...payload, fields })],
    )
  }
  const body = formatLegacyLaborComment(item.quoteInfo)
  if (body) {
    await client.query(
      `INSERT INTO labor_comments (labor_fee_confirmation_id, author_union_id, author_name, body, comment_type, source_key, created_at)
       VALUES ($1, $2, $3, $4, 'general', $5, COALESCE($6::timestamptz, now()))`,
      [labor.rows[0]!.id, user?.feishu_union_id ?? importer.unionId, user?.name ?? importer.name, body, LEGACY_LABOR_COMMENT_SOURCE_KEY, createdAt],
    )
  }
  return labor.rows[0]!.id
}

const args = process.argv.slice(2)
const fromFile = optionValue(args, '--from-file')
const apply = args.includes('--apply')
if (args.some((arg, index) => arg.startsWith('--') && !['--from-file', '--apply'].includes(arg) && args[index - 1] !== '--from-file')) throw new Error(`unknown_option; ${usage}`)
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')

const records = readRecords(await readFile(fromFile, 'utf8'))
const source = records.filter((record) => String(record.fields['状态'] ?? '').trim() !== '已归档').map(mapLegacyLabor)
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
try {
  const importer = await loadLegacyImportActor(pool)
  const usersResult = await pool.query<LocalUser>('SELECT id, name, feishu_union_id, is_active FROM users WHERE is_active = true ORDER BY name, id')
  const byName = userMap(usersResult.rows)
  const quoteIds = [...new Set(source.map((item) => item.oldQuoteId).filter((id): id is string => Boolean(id)))]
  const quotesResult = quoteIds.length
    ? await pool.query<LocalQuote>(`SELECT id, feishu_record_id, payload #>> '{fields,旧系统ID}' AS legacy_id FROM quotes WHERE deleted_at IS NULL AND (feishu_record_id = ANY($1::text[]) OR payload #>> '{fields,旧系统ID}' = ANY($1::text[])) ORDER BY created_at ASC, id ASC`, [quoteIds])
    : { rows: [] as LocalQuote[] }
  const quotes = quoteMap(quotesResult.rows)
  const existingResult = await pool.query<{ legacy_labor_id: string }>('SELECT legacy_labor_id FROM labor_fee_confirmations WHERE deleted_at IS NULL AND legacy_labor_id IS NOT NULL')
  const existing = new Set(existingResult.rows.map((row) => row.legacy_labor_id))
  const plan = source.map((item) => {
    const candidates = item.quoterName ? (byName.get(item.quoterName) ?? []) : []
    return { item, quote: item.oldQuoteId ? quotes.get(item.oldQuoteId) : undefined, user: candidates.length === 1 ? candidates[0] : undefined, duplicateUser: candidates.length > 1, alreadyImported: existing.has(item.recordId) }
  })
  const report = {
    sourceFile: fromFile,
    sourceCount: records.length,
    skippedArchived: records.length - source.length,
    importable: source.length,
    alreadyImported: plan.filter((row) => row.alreadyImported).length,
    toCreate: plan.filter((row) => !row.alreadyImported).length,
    matchedQuotes: plan.filter((row) => Boolean(row.quote)).length,
    unmatchedQuotes: plan.filter((row) => Boolean(row.item.oldQuoteId) && !row.quote).length,
    withoutQuoteId: plan.filter((row) => !row.item.oldQuoteId).length,
    missingQuoter: plan.filter((row) => Boolean(row.item.quoterName) && !row.user && !row.duplicateUser).length,
    ambiguousQuoter: plan.filter((row) => row.duplicateUser).length,
    missingFinalPrice: plan.filter((row) => row.item.finalPrice == null).length,
    missingFinalPlateFee: plan.filter((row) => row.item.finalPlateFee == null).length,
    apply,
  }
  console.info(JSON.stringify(report, null, 2))
  if (!apply) {
    console.info('dry-run only; pass --apply to write local database records. No Feishu writes or notifications are performed.')
  } else {
    let created = 0
    for (const row of plan.filter((item) => !item.alreadyImported)) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`legacy-labor:${row.item.recordId}`])
        const check = await client.query('SELECT id FROM labor_fee_confirmations WHERE legacy_labor_id = $1 AND deleted_at IS NULL FOR UPDATE', [row.item.recordId])
        if (!check.rowCount) {
          await insertOne(client, row.item, row.quote, row.user, importer)
          created += 1
        }
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally { client.release() }
    }
    console.info(JSON.stringify({ ok: true, created, skippedExisting: plan.filter((item) => item.alreadyImported).length, notifications: 0, feishuWrites: 0 }))
  }
} finally {
  await pool.end()
}
