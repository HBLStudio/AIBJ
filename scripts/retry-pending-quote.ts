import '../shared/load-env.js'
import { Client } from 'pg'

const usage = 'usage: npm.cmd run db:retry-pending-quote -- --quote-id <uuid> [--apply --confirm <uuid>]'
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
  const quoteResult = await client.query<{ id: string; sync_status: string; feishu_record_id: string | null; updated_at: Date }>(
    `SELECT id, sync_status, feishu_record_id, updated_at
     FROM quotes WHERE id = $1 AND deleted_at IS NULL`,
    [quoteId],
  )
  const jobsResult = await client.query<{ id: string; status: string; attempts: number; max_attempts: number; last_error: string | null }>(
    `SELECT id, status, attempts, max_attempts, last_error
     FROM jobs
     WHERE job_type = 'feishu.quote.create' AND payload->>'quoteId' = $1
     ORDER BY created_at, id`,
    [quoteId],
  )
  const outboxResult = await client.query<{ id: string; status: string; attempts: number; last_error: string | null }>(
    `SELECT id, status, attempts, last_error
     FROM outbox_messages
     WHERE topic = 'feishu.quote.create' AND aggregate_id = $1
     ORDER BY created_at, id`,
    [quoteId],
  )
  const quote = quoteResult.rows[0]
  const deadLetterJobs = jobsResult.rows.filter((job) => job.status === 'dead_letter')
  const deadLetterOutbox = outboxResult.rows.filter((outbox) => outbox.status === 'dead_letter')
  const blockers: string[] = []
  if (!quote) blockers.push('quote_not_found')
  else {
    if (quote.sync_status !== 'pending') blockers.push('quote_not_pending')
    if (quote.feishu_record_id !== null) blockers.push('quote_already_has_feishu_record')
  }
  if (jobsResult.rowCount !== 1) blockers.push('creation_job_count_invalid')
  else if (deadLetterJobs.length !== 1) blockers.push('creation_job_not_dead_letter')
  if (outboxResult.rowCount !== 1) blockers.push('creation_outbox_count_invalid')
  else if (deadLetterOutbox.length !== 1) blockers.push('creation_outbox_not_dead_letter')
  const actionable = quote?.sync_status === 'pending'
    && quote.feishu_record_id === null
    && jobsResult.rowCount === 1
    && outboxResult.rowCount === 1
    && deadLetterJobs.length === 1
    && deadLetterOutbox.length === 1
  const report = {
    quoteId,
    quote: quote ?? null,
    jobs: jobsResult.rows,
    outbox: outboxResult.rows,
    actionable,
    blockers,
    mode: apply ? 'apply' : 'dry_run',
    next: actionable && !apply ? `Review this report, then rerun with --apply --confirm ${quoteId}.` : null,
  }
  if (!apply) {
    console.info(JSON.stringify(report))
    process.exitCode = quote ? 0 : 2
  } else {
    if (!actionable) throw new Error(`quote_recovery_not_actionable:${JSON.stringify(report)}`)
    await client.query('BEGIN')
    try {
      const lockedQuote = await client.query(
        `SELECT id FROM quotes
         WHERE id = $1 AND deleted_at IS NULL AND sync_status = 'pending' AND feishu_record_id IS NULL
         FOR UPDATE`,
        [quoteId],
      )
      if (lockedQuote.rowCount !== 1) throw new Error('quote_recovery_precondition_changed')
      const job = await client.query(
        `UPDATE jobs
         SET status = 'pending', attempts = 0, available_at = now(), leased_until = NULL,
             lease_owner = NULL, last_error = NULL, dead_lettered_at = NULL, completed_at = NULL
         WHERE job_type = 'feishu.quote.create' AND payload->>'quoteId' = $1 AND status = 'dead_letter'
         RETURNING id`,
        [quoteId],
      )
      const outbox = await client.query(
        `UPDATE outbox_messages
         SET status = 'pending', available_at = now(), leased_until = NULL, last_error = NULL, processed_at = NULL
         WHERE topic = 'feishu.quote.create' AND aggregate_id = $1 AND status = 'dead_letter'
         RETURNING id`,
        [quoteId],
      )
      if (job.rowCount !== 1 || outbox.rowCount !== 1) throw new Error('quote_recovery_precondition_changed')
      await client.query('COMMIT')
      console.info(JSON.stringify({ ...report, retried: true, next: 'Worker will process the reset job asynchronously.' }))
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    }
  }
} finally {
  await client.end()
}
