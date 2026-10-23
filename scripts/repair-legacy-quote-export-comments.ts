import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { quotePayloadFields } from '../api/src/quote-payload.js'
import { assertExistingComment, planExportComments, SOURCE_KEY } from './backfill-legacy-quote-export-comments.js'
import { buildLegacyQuoteComment, loadLegacyCommentSources } from './legacy-quote-comment-source.js'

const BASELINE = 'logs/legacy_quote_export_details_20261023-apply-1792722238616/plan.json'
type Planned = ReturnType<typeof planExportComments>[number]
type Target = Parameters<typeof planExportComments>[0][number]

export function assertRepairableComment(actual: Record<string, unknown>, original: Planned, corrected: Planned) {
  assert.equal(actual.quote_id, original.quoteId, 'repair_quote_mismatch')
  assert.equal(actual.id, original.id, 'repair_id_mismatch')
  assert.equal(actual.source_key, SOURCE_KEY, 'repair_source_mismatch')
  assert.ok(actual.body === original.body || actual.body === corrected.body, 'repair_comment_edited_by_user')
  assertExistingComment(actual, { ...corrected, body: String(actual.body) })
}

async function main() {
  const args = process.argv.slice(2)
  if (args.some((arg) => !['--apply', '--rehearse'].includes(arg)) || new Set(args).size !== args.length
    || args.length > 1) throw new Error('invalid_arguments')
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL_required')
  const apply = args.includes('--apply')
  const rehearse = args.includes('--rehearse')
  const mutating = apply || rehearse
  const mode = apply ? 'apply' : rehearse ? 'rehearse-rollback' : 'dry-run'
  const output = path.resolve('logs', SOURCE_KEY + '-repair-' + mode + '-' + Date.now())
  const baseline = JSON.parse(await readFile(BASELINE, 'utf8')) as { sourceKey: string; plan: Planned[] }
  assert.equal(baseline.sourceKey, SOURCE_KEY, 'baseline_source_mismatch')
  const ids = baseline.plan.map((item) => item.quoteId)
  assert.equal(ids.length, 1690, 'baseline_count_mismatch')
  assert.equal(new Set(ids).size, ids.length, 'baseline_duplicate')
  const db = new Client({ connectionString: process.env.DATABASE_URL, statement_timeout: 30_000 })
  await db.connect()
  try {
    await db.query(mutating ? 'BEGIN ISOLATION LEVEL REPEATABLE READ' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await db.query("SET LOCAL lock_timeout = '5s'")
    if (mutating) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [SOURCE_KEY])
    const targets = await db.query<Target>(
      'SELECT q.id, q.feishu_record_id, q.status, q.payload, q.created_at, q.deleted_at, u.feishu_union_id AS author_union_id, u.name AS quoter_user_name '
      + "FROM quotes q LEFT JOIN users u ON u.feishu_union_id = COALESCE(q.payload #>> '{fields,报价员,0,union_id}', q.payload #>> '{fields,报价员,0,id}') "
      + 'WHERE q.id = ANY($1::uuid[]) ORDER BY q.id' + (mutating ? ' FOR UPDATE OF q' : ''), [ids],
    )
    assert.equal(targets.rows.length, ids.length, 'target_coverage_mismatch')
    const oldIds = targets.rows.map((quote) => String(quotePayloadFields(quote.payload).旧系统ID).trim())
    const sources = await loadLegacyCommentSources(oldIds)
    const originalById = new Map(baseline.plan.map((item) => [item.quoteId, item]))
    const plan = planExportComments(targets.rows, oldIds.map((id) => ({ quoteDetails: buildLegacyQuoteComment(sources.get(id)!) })))
      .map((item) => ({ ...item, id: originalById.get(item.quoteId)!.id }))
    const before = await db.query('SELECT * FROM quote_comments WHERE quote_id = ANY($1::uuid[]) ORDER BY id' + (mutating ? ' FOR UPDATE' : ''), [ids])
    const batch = before.rows.filter((row) => row.source_key === SOURCE_KEY)
    assert.equal(batch.length, ids.length, 'batch_coverage_mismatch')
    const batchByQuote = new Map(batch.map((row) => [row.quote_id as string, row]))
    for (const item of plan) assertRepairableComment(batchByQuote.get(item.quoteId)!, originalById.get(item.quoteId)!, item)
    const changes = plan.filter((item) => batchByQuote.get(item.quoteId)!.body !== item.body)
      .map((item) => ({ ...item, id: batchByQuote.get(item.quoteId)!.id }))
    const changedIds = new Set(changes.map((item) => item.id))
    const preserved = before.rows.filter((row) => !changedIds.has(row.id))
    const missingHistoricalCost = plan.filter((item) => item.body.split(String.fromCharCode(10)).includes('采购成本：-'))
      .map((item) => ({ quoteId: item.quoteId, recordId: item.recordId, legacyRecordId: oldIds[plan.indexOf(item)] }))
    await mkdir(output, { recursive: true })
    await writeFile(path.join(output, 'plan.json'), JSON.stringify({ mode, baseline: BASELINE, plan: changes,
      existingComments: before.rows, legacySources: [...sources.values()], missingHistoricalCost }, null, 2))
    let updated = 0
    if (mutating && changes.length) {
      const result = await db.query(
        "UPDATE quote_comments c SET body = x.body, edited_at = now() FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, body text) WHERE c.id = x.id AND c.source_key = $2 RETURNING c.id",
        [JSON.stringify(changes), SOURCE_KEY],
      )
      updated = result.rowCount ?? 0
      assert.equal(updated, changes.length, 'update_count_mismatch')
    }
    if (mutating) {
      const after = await db.query('SELECT * FROM quote_comments WHERE quote_id = ANY($1::uuid[]) ORDER BY id', [ids])
      assert.equal(after.rows.length, before.rows.length, 'comment_count_changed')
      const byId = new Map(after.rows.map((row) => [row.id, row]))
      assert.deepEqual(preserved.map((row) => byId.get(row.id)), preserved, 'other_comments_changed')
      for (const item of plan) {
        const previous = batchByQuote.get(item.quoteId)!
        const actual = byId.get(previous.id)!
        assertExistingComment(actual, item)
        assert.deepEqual({ ...actual, body: previous.body, edited_at: previous.edited_at }, previous, 'comment_metadata_changed')
      }
    }
    const summary = { mode, targetCount: plan.length, wouldUpdate: mutating ? 0 : changes.length,
      updated: apply ? updated : 0, verifiedThenRolledBack: rehearse ? updated : 0,
      alreadyCorrect: plan.length - changes.length, preservedComments: preserved.length,
      frozenLegacySummaries: [...sources.values()].filter((source) => source.frozenMetrics).length,
      missingHistoricalCost: missingHistoricalCost.length,
      sample: plan.filter((item) => ['recvw9opaBw54P', 'recvw9osbvbLhI'].includes(item.recordId ?? '')),
      output }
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
