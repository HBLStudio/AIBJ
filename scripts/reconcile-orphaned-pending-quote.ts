import '../shared/load-env.js'
import crypto from 'node:crypto'
import { Client } from 'pg'

const usage = 'usage: npm.cmd run db:reconcile-orphaned-pending-quote -- --quote-id <uuid> [--apply --confirm <uuid>]'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function optionValue(args: string[], option: string) {
  const indexes = args.flatMap((argument, index) => argument === option ? [index] : [])
  if (indexes.length > 1) throw new Error(`${option}_repeated; ${usage}`)
  const index = indexes[0] ?? -1
  if (index === -1) return undefined
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${option}_value_required; ${usage}`)
  return value
}

const args = process.argv.slice(2)
const quoteId = optionValue(args, '--quote-id')
const confirmation = optionValue(args, '--confirm')
const applyCount = args.filter((argument) => argument === '--apply').length
if (applyCount > 1) throw new Error(`apply_repeated; ${usage}`)
const apply = applyCount === 1
const knownOptions = new Set(['--quote-id', '--confirm', '--apply'])
for (let index = 0; index < args.length; index += 1) {
  const argument = args[index]!
  if (!knownOptions.has(argument)) {
    if (index > 0 && ['--quote-id', '--confirm'].includes(args[index - 1]!)) continue
    throw new Error(`unknown_option:${argument}; ${usage}`)
  }
}
if (!quoteId || !uuidPattern.test(quoteId)) throw new Error(`quote_id_invalid; ${usage}`)
if (!apply && confirmation) throw new Error(`confirm_requires_apply; ${usage}`)
if (apply && confirmation !== quoteId) throw new Error(`confirmation_must_match_quote_id; ${usage}`)
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
try {
  const quoteResult = await client.query<{
    id: string; sync_status: string; feishu_record_id: string | null; status: string; version: string; updated_at: Date
  }>(
    `SELECT id, sync_status, feishu_record_id, status, version, updated_at
     FROM quotes WHERE id = $1 AND deleted_at IS NULL`, [quoteId],
  )
  const creationOutbox = await client.query<{ id: string; status: string }>(
    `SELECT id, status FROM outbox_messages
     WHERE topic = 'feishu.quote.create' AND aggregate_id = $1 ORDER BY created_at, id`, [quoteId],
  )
  const creationJobs = await client.query<{ id: string; status: string }>(
    `SELECT id, status FROM jobs
     WHERE job_type = 'feishu.quote.create' AND payload->>'quoteId' = $1 ORDER BY created_at, id`, [quoteId],
  )
  const activeOutbox = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM outbox_messages
     WHERE aggregate_type = 'quote' AND aggregate_id = $1 AND status IN ('pending', 'retrying', 'running')`, [quoteId],
  )
  const activeJobs = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM jobs
     WHERE payload->>'quoteId' = $1 AND status IN ('pending', 'retrying', 'running')`, [quoteId],
  )
  const saveRecords = await client.query<{ count: string; pending: string; dead_letter: string }>(
    `SELECT count(*)::text,
            count(*) FILTER (WHERE sync_status = 'pending')::text AS pending,
            count(*) FILTER (WHERE sync_status = 'dead_letter')::text AS dead_letter
     FROM quote_save_records WHERE quote_id = $1`, [quoteId],
  )
  const quote = quoteResult.rows[0]
  const blockers: string[] = []
  if (!quote) blockers.push('quote_not_found')
  else {
    if (quote.sync_status !== 'pending') blockers.push('quote_sync_status_not_pending')
    if (quote.feishu_record_id !== null) blockers.push('quote_already_has_feishu_record')
  }
  if (creationOutbox.rowCount !== 0) blockers.push('creation_outbox_already_exists')
  if (creationJobs.rowCount !== 0) blockers.push('creation_job_already_exists')
  if (Number(activeOutbox.rows[0]?.count ?? 0) !== 0) blockers.push('active_outbox_exists')
  if (Number(activeJobs.rows[0]?.count ?? 0) !== 0) blockers.push('active_job_exists')
  const actionable = Boolean(quote)
    && quote?.sync_status === 'pending'
    && quote?.feishu_record_id === null
    && creationOutbox.rowCount === 0
    && creationJobs.rowCount === 0
    && Number(activeOutbox.rows[0]?.count ?? 0) === 0
    && Number(activeJobs.rows[0]?.count ?? 0) === 0
  const report = {
    quoteId,
    quote: quote ?? null,
    creationOutbox: creationOutbox.rows,
    creationJobs: creationJobs.rows,
    saveRecords: saveRecords.rows[0] ?? null,
    actionable,
    blockers,
    mode: apply ? 'apply' : 'dry_run',
    next: actionable && !apply ? `Review this report, then rerun with --apply --confirm ${quoteId}.` : null,
  }
  if (!apply) {
    console.info(JSON.stringify(report))
    process.exitCode = quote ? 0 : 2
  } else {
    if (!actionable) throw new Error(`orphan_quote_not_actionable:${JSON.stringify(report)}`)
    await client.query('BEGIN')
    try {
      const lockedQuote = await client.query<{ id: string; version: string }>(
        `SELECT id, version FROM quotes
         WHERE id = $1 AND deleted_at IS NULL
           AND sync_status = 'pending' AND feishu_record_id IS NULL FOR UPDATE`, [quoteId],
      )
      if (lockedQuote.rowCount !== 1) throw new Error('orphan_quote_precondition_changed')
      const existing = await client.query(
        `SELECT 1 FROM outbox_messages WHERE topic = 'feishu.quote.create' AND aggregate_id = $1
         UNION ALL SELECT 1 FROM jobs WHERE job_type = 'feishu.quote.create' AND payload->>'quoteId' = $1`, [quoteId],
      )
      if (existing.rowCount !== 0) throw new Error('orphan_quote_creation_queue_already_exists')
      const outboxId = crypto.randomUUID()
      await client.query(
        `INSERT INTO outbox_messages (id, topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ($1, 'feishu.quote.create', 'quote', $2, $3, $4)`,
        [outboxId, quoteId, { quoteId }, `feishu.quote.create:${quoteId}`],
      )
      await client.query(
        `INSERT INTO jobs (job_type, payload, idempotency_key)
         VALUES ('feishu.quote.create', $1, $2)
         ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
        [{ quoteId, outboxId }, `feishu.quote.create:${outboxId}`],
      )
      await client.query(
        `INSERT INTO audit_logs (id, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, 'quote.sync.repair_create_enqueue', 'quote', $2, $3, $4, 'admin_script')`,
        [crypto.randomUUID(), quoteId, { sync_status: quote?.sync_status, feishu_record_id: null }, { outboxId, version: lockedQuote.rows[0]!.version }],
      )
      await client.query('COMMIT')
      console.info(JSON.stringify({ ...report, repaired: true, outboxId, next: 'Worker will create the Feishu quote; retry save-record dead letters only after the record exists.' }))
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    }
  }
} finally {
  await client.end()
}
