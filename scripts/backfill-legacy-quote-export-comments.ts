import '../shared/load-env.js'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { isLegacyImportedQuote } from '../shared/legacy-quote.js'
import { buildLegacyQuoteComment, loadLegacyCommentSources } from './legacy-quote-comment-source.js'
import { quotePayloadFields } from '../api/src/quote-payload.js'
import { personUnionId } from '../api/src/quote-store-records.js'

export const SOURCE_KEY = 'legacy_quote_export_details_20261023'
export const TARGET_WHERE = `q.deleted_at IS NULL AND q.status = 'quote_review'
  AND NULLIF(BTRIM(q.payload #>> '{fields,旧系统ID}'), '') IS NOT NULL`

type TargetQuote = {
  id: string
  feishu_record_id: string | null
  status: string
  payload: unknown
  created_at: Date
  deleted_at: Date | null
  author_union_id: string | null
  quoter_user_name: string | null
}

type PlannedComment = {
  id: string
  quoteId: string
  recordId: string | null
  authorUnionId: string
  authorName: string
  body: string
  commentType: 'general'
  sourceKey: string
}

export function planExportComments(quotes: TargetQuote[], rows: Array<{ quoteDetails: string }>): PlannedComment[] {
  assert.equal(rows.length, quotes.length, 'export_row_count_mismatch')
  return quotes.map((quote, index) => {
    const fields = quotePayloadFields(quote.payload)
    if (quote.deleted_at || quote.status !== 'quote_review' || !isLegacyImportedQuote(fields)) {
      throw new Error(`ineligible_quote:${quote.id}`)
    }
    const authorUnionId = personUnionId(fields.报价员)
    if (!authorUnionId || authorUnionId !== quote.author_union_id || !quote.quoter_user_name?.trim()) {
      throw new Error(`assigned_quoter_missing:${quote.id}`)
    }
    const body = rows[index]!.quoteDetails
    if (!body.trim()) throw new Error(`export_details_empty:${quote.id}`)
    return {
      id: crypto.randomUUID(), quoteId: quote.id, recordId: quote.feishu_record_id,
      authorUnionId, authorName: quote.quoter_user_name, body,
      commentType: 'general', sourceKey: SOURCE_KEY,
    }
  })
}

export function assertExistingComment(actual: Record<string, unknown>, expected: PlannedComment) {
  assert.equal(actual.author_union_id, expected.authorUnionId, `comment_author_mismatch:${expected.quoteId}`)
  assert.equal(actual.author_name, expected.authorName, `comment_author_name_mismatch:${expected.quoteId}`)
  assert.equal(actual.body, expected.body, `comment_body_mismatch:${expected.quoteId}`)
  assert.equal(actual.comment_type, 'general', `comment_type_mismatch:${expected.quoteId}`)
  assert.equal(actual.withdrawn_at, null, `comment_withdrawn:${expected.quoteId}`)
  assert.equal(actual.approval_action, null, `comment_is_approval:${expected.quoteId}`)
}

async function main() {
  const args = process.argv.slice(2)
  if (args.some((arg) => !['--apply', '--rehearse'].includes(arg)) || new Set(args).size !== args.length
    || (args.includes('--apply') && args.includes('--rehearse'))) throw new Error('invalid_arguments')
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL_required')
  const apply = args.includes('--apply')
  const rehearse = args.includes('--rehearse')
  const mutating = apply || rehearse
  const mode = apply ? 'apply' : rehearse ? 'rehearse-rollback' : 'dry-run'
  const output = path.resolve('logs', `${SOURCE_KEY}-${mode}-${Date.now()}`)
  const db = new Client({ connectionString: process.env.DATABASE_URL, statement_timeout: 30_000 })
  await db.connect()
  try {
    await db.query(mutating ? 'BEGIN ISOLATION LEVEL REPEATABLE READ' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await db.query("SET LOCAL lock_timeout = '5s'")
    if (mutating) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [SOURCE_KEY])
    const targets = await db.query<TargetQuote>(
      `SELECT q.id, q.feishu_record_id, q.status, q.payload, q.created_at, q.deleted_at,
              u.feishu_union_id AS author_union_id, u.name AS quoter_user_name
         FROM quotes q
         LEFT JOIN users u ON u.feishu_union_id = COALESCE(
           q.payload #>> '{fields,报价员,0,union_id}', q.payload #>> '{fields,报价员,0,id}')
        WHERE ${TARGET_WHERE}
        ORDER BY q.id ${mutating ? 'FOR UPDATE OF q' : ''}`,
    )
    const oldIds = targets.rows.map((quote) => String(quotePayloadFields(quote.payload).旧系统ID).trim())
    const sources = await loadLegacyCommentSources(oldIds)
    const rows = oldIds.map((id) => ({ quoteDetails: buildLegacyQuoteComment(sources.get(id)!) }))
    const plan = planExportComments(targets.rows, rows)
    const ids = plan.map((item) => item.quoteId)
    const existing = await db.query(
      'SELECT * FROM quote_comments WHERE quote_id = ANY($1::uuid[]) AND source_key = $2', [ids, SOURCE_KEY],
    )
    const byQuote = new Map(existing.rows.map((row) => [row.quote_id as string, row]))
    for (const item of plan) {
      const previous = byQuote.get(item.quoteId)
      if (previous) assertExistingComment(previous, item)
    }
    const pending = plan.filter((item) => !byQuote.has(item.quoteId))
    const before = await db.query(
      `SELECT id, quote_id, author_union_id, author_name, body, comment_type, source_key,
              approval_action, created_at, withdrawn_at, edited_at
         FROM quote_comments WHERE quote_id = ANY($1::uuid[]) ORDER BY id`, [ids],
    )
    await mkdir(output, { recursive: true })
    await writeFile(path.join(output, 'plan.json'), JSON.stringify({ mode, sourceKey: SOURCE_KEY, plan, existingComments: before.rows }, null, 2))
    let inserted = 0
    if (mutating && pending.length) {
      const result = await db.query(
        `INSERT INTO quote_comments (id, quote_id, author_union_id, author_name, body, comment_type, source_key)
         SELECT x.id, x."quoteId", x."authorUnionId", x."authorName", x.body, 'general', $2
           FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, "quoteId" uuid, "authorUnionId" text, "authorName" text, body text)
         ON CONFLICT (quote_id, source_key)
         WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL DO NOTHING RETURNING id`, [JSON.stringify(pending), SOURCE_KEY],
      )
      inserted = result.rowCount ?? 0
      assert.equal(inserted, pending.length, 'insert_count_mismatch')
    }
    if (mutating) {
      const after = await db.query(
        'SELECT * FROM quote_comments WHERE quote_id = ANY($1::uuid[]) AND source_key = $2', [ids, SOURCE_KEY],
      )
      assert.equal(after.rows.length, plan.length, 'comment_coverage_mismatch')
      const actualByQuote = new Map(after.rows.map((row) => [row.quote_id as string, row]))
      for (const item of plan) assertExistingComment(actualByQuote.get(item.quoteId)!, item)
      const preserved = await db.query(
        `SELECT id, quote_id, author_union_id, author_name, body, comment_type, source_key,
                approval_action, created_at, withdrawn_at, edited_at
           FROM quote_comments WHERE id = ANY($1::uuid[]) ORDER BY id`, [before.rows.map((row) => row.id)],
      )
      assert.deepEqual(preserved.rows, before.rows, 'existing_comments_changed')
    }
    const summary = { mode, targetCount: plan.length, alreadyPresent: byQuote.size,
      inserted: apply ? inserted : 0, verifiedThenRolledBack: rehearse ? inserted : 0,
      wouldInsert: mutating ? 0 : pending.length, preservedComments: before.rows.length,
      authors: Object.fromEntries([...new Set(plan.map((item) => item.authorName))].map((name) => [name, plan.filter((item) => item.authorName === name).length])),
      sample: plan.slice(0, 3).map(({ recordId, authorName, body }) => ({ recordId, authorName, body })), output }
    await writeFile(path.join(output, 'verified.json'), JSON.stringify(summary, null, 2))
    await db.query(apply ? 'COMMIT' : 'ROLLBACK')
    await writeFile(path.join(output, 'result.json'), JSON.stringify({ ...summary, completedAt: new Date().toISOString() }, null, 2))
    console.log(JSON.stringify(summary, null, 2))
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    await db.end()
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main()
