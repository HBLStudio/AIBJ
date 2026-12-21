import '../shared/load-env.js'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { progressDate } from '../api/src/production-progress-rules.js'

const usage = 'usage: npm.cmd run db:archive-dead-letters -- [--recommendation archive_or_ignore|resolved_feishu_tasks|remaining] [--apply --confirm <selected-count>]'
const ALLOWED_RECOMMENDATIONS = ['archive_or_ignore', 'resolved_feishu_tasks', 'remaining'] as const
const ALLOWED_RECOMMENDATION = 'archive_or_ignore'
const MAX_SAMPLE_IDS = 5

type SelectedJob = {
  id: string
  job_type: string
  error_summary: string | null
  outbox_id: string | null
  record_id: string | null
  dead_lettered_at: Date | null
  delivery_id: string | null
}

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
const recommendation = optionValue(args, '--recommendation') ?? ALLOWED_RECOMMENDATION
const confirmation = optionValue(args, '--confirm')
const applyCount = args.filter((argument) => argument === '--apply').length
if (applyCount > 1) throw new Error(`apply_repeated; ${usage}`)
const apply = applyCount === 1
const knownOptions = new Set(['--recommendation', '--confirm', '--apply'])
for (let index = 0; index < args.length; index += 1) {
  const argument = args[index]!
  if (!knownOptions.has(argument)) {
    if (index > 0 && ['--recommendation', '--confirm'].includes(args[index - 1]!)) continue
    throw new Error(`unknown_option:${argument}; ${usage}`)
  }
}
if (!(ALLOWED_RECOMMENDATIONS as readonly string[]).includes(recommendation)) {
  throw new Error(`recommendation_not_supported:${recommendation}; ${usage}`)
}
if (!apply && confirmation) throw new Error(`confirm_requires_apply; ${usage}`)
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const archiveOrIgnoreSql = `
  SELECT j.id,
         left(j.job_type, 120) AS job_type,
         COALESCE(NULLIF(left(j.last_error, 160), ''), 'unknown_error') AS error_summary,
         left(j.payload->>'outboxId', 100) AS outbox_id,
         left(j.payload->>'recordId', 100) AS record_id,
         j.dead_lettered_at
  FROM jobs j
  LEFT JOIN quotes q ON q.id::text = j.payload->>'quoteId'
  LEFT JOIN production_orders po ON po.feishu_record_id = j.payload->>'recordId'
  WHERE j.status = 'dead_letter'
    AND COALESCE(NULLIF(left(j.last_error, 160), ''), 'unknown_error') ILIKE '%RecordIdNotFound%'
    AND NULLIF(j.payload->>'recordId', '') IS NOT NULL
    AND (
      (j.job_type = 'feishu.quote.sync' AND q.id IS NULL)
      OR (j.job_type = 'feishu.reference.sync')
      OR (j.job_type = 'feishu.production_order.sync' AND (po.id IS NULL OR po.deleted_at IS NOT NULL))
    )
  ORDER BY j.dead_lettered_at DESC NULLS LAST, j.created_at DESC, j.id DESC
`

const remainingSql = `
  SELECT j.id,
         left(j.job_type, 120) AS job_type,
         COALESCE(NULLIF(left(j.last_error, 160), ''), 'unknown_error') AS error_summary,
         left(j.payload->>'outboxId', 100) AS outbox_id,
         left(j.payload->>'recordId', 100) AS record_id,
         j.dead_lettered_at
  FROM jobs j
  WHERE j.status = 'dead_letter'
  ORDER BY j.dead_lettered_at DESC NULLS LAST, j.created_at DESC, j.id DESC
`

const resolvedFeishuTasksSql = `
  SELECT j.id,
         left(j.job_type, 120) AS job_type,
         COALESCE(NULLIF(left(j.last_error, 160), ''), 'unknown_error') AS error_summary,
         left(j.payload->>'outboxId', 100) AS outbox_id,
         left(j.payload->>'recordId', 100) AS record_id,
         j.dead_lettered_at,
         d.id::text AS delivery_id
  FROM jobs j
  LEFT JOIN production_progress_deliveries d ON d.id::text = j.payload->>'deliveryId'
  WHERE j.status = 'dead_letter'
    AND (
      (j.job_type = 'feishu.contact.sync'
       AND j.last_error IN ('fetch failed', 'feishu_dns_unavailable')
       AND EXISTS (SELECT 1 FROM jobs newer WHERE newer.job_type = j.job_type
         AND newer.status = 'completed' AND newer.created_at > j.created_at))
      OR (j.job_type = 'production.progress.deliver'
       AND d.status = 'pending' AND d.summary_date < $1::date
       AND d.first_send_attempt_at IS NULL AND d.message_id IS NULL)
    )
  ORDER BY j.dead_lettered_at DESC NULLS LAST, j.created_at DESC, j.id DESC
`

const selectSql = recommendation === 'remaining' ? remainingSql
  : recommendation === 'resolved_feishu_tasks' ? resolvedFeishuTasksSql : archiveOrIgnoreSql
const emptyNext = recommendation === 'remaining'
  ? 'No matching remaining dead letters.'
  : recommendation === 'resolved_feishu_tasks'
    ? 'Only contact syncs superseded by a later success and unattempted expired progress reminders are selected.'
    : 'No matching archive_or_ignore dead letters.'

const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
try {
  const totalResult = await client.query<{ total: string }>(
    `SELECT count(*)::text AS total FROM jobs WHERE status = 'dead_letter'`,
  )
  const queryParams = recommendation === 'resolved_feishu_tasks' ? [progressDate()] : []
  const selectedResult = await client.query<SelectedJob>(selectSql, queryParams)
  const selected = selectedResult.rows
  const outboxIds = [...new Set(selected.map((row) => row.outbox_id).filter((id): id is string => Boolean(id)))]
  const sampleJobIds = selected.slice(0, MAX_SAMPLE_IDS).map((row) => row.id)
  const sampleRecordIds = [...new Set(selected.map((row) => row.record_id).filter((id): id is string => Boolean(id)))].slice(0, MAX_SAMPLE_IDS)
  const remainingIfArchived = Number(totalResult.rows[0]?.total ?? 0) - selected.length
  const report = {
    generatedAt: new Date().toISOString(),
    mode: apply ? 'apply' : 'dry_run',
    recommendation,
    totalDeadLetters: Number(totalResult.rows[0]?.total ?? 0),
    selectedCount: selected.length,
    selectedWithOutbox: outboxIds.length,
    remainingDeadLettersIfArchived: remainingIfArchived,
    sampleJobIds,
    sampleRecordIds,
    latestDeadLetteredAt: selected[0]?.dead_lettered_at ?? null,
    next: apply
      ? null
      : (selected.length === 0
        ? emptyNext
        : `Review this report, then rerun with --apply --confirm ${selected.length}.`),
  }
  if (!apply) {
    console.info(JSON.stringify(report))
    process.exitCode = 0
  } else {
    if (selected.length === 0) throw new Error(`no_matching_dead_letters:${JSON.stringify(report)}`)
    if (confirmation !== String(selected.length)) throw new Error(`confirmation_must_match_selected_count:${JSON.stringify(report)}`)
    await client.query('BEGIN')
    try {
      const locked = await client.query<SelectedJob>(`${selectSql} FOR UPDATE OF j`, queryParams)
      if (locked.rowCount !== selected.length) throw new Error('archive_precondition_changed')
      const lockedIds = locked.rows.map((row) => row.id)
      const lockedOutboxIds = [...new Set(locked.rows.map((row) => row.outbox_id).filter((id): id is string => Boolean(id)))]
      if (recommendation === 'resolved_feishu_tasks') {
        const deliveryIds = [...new Set(locked.rows.map((row) => row.delivery_id).filter((id): id is string => Boolean(id)))]
        if (deliveryIds.length) {
          const deliveries = await client.query<{
            id: string
            status: string
            summary_date: string
            first_send_attempt_at: Date | null
            message_id: string | null
          }>(
            `SELECT id::text AS id, status, summary_date::text AS summary_date, first_send_attempt_at, message_id
             FROM production_progress_deliveries WHERE id = ANY($1::uuid[]) FOR UPDATE`,
            [deliveryIds],
          )
          if (deliveries.rowCount !== deliveryIds.length || deliveries.rows.some((row) => row.status !== 'pending'
            || row.summary_date >= progressDate() || row.first_send_attempt_at !== null || row.message_id !== null)) {
            throw new Error('resolved_progress_delivery_precondition_changed')
          }
          const expired = await client.query(
            `UPDATE production_progress_deliveries
             SET status = 'expired'
             WHERE id = ANY($1::uuid[]) AND status = 'pending' AND summary_date < $2::date
               AND first_send_attempt_at IS NULL AND message_id IS NULL
             RETURNING id`,
            [deliveryIds, progressDate()],
          )
          if (expired.rowCount !== deliveryIds.length) throw new Error('resolved_progress_delivery_precondition_changed')
        }
      }
      if (lockedOutboxIds.length > 0 && recommendation !== 'remaining') {
        const outboxState = await client.query<{ id: string; status: string }>(
          `SELECT id::text AS id, status FROM outbox_messages WHERE id = ANY($1::uuid[]) FOR UPDATE`,
          [lockedOutboxIds],
        )
        if (outboxState.rowCount !== lockedOutboxIds.length) throw new Error('archive_outbox_missing')
        if (outboxState.rows.some((row) => row.status !== 'dead_letter')) throw new Error('archive_outbox_not_dead_letter')
      }
      const jobs = await client.query<{ id: string }>(
        `UPDATE jobs
         SET status = 'archived',
             completed_at = now(),
             leased_until = NULL,
             lease_owner = NULL
         WHERE id = ANY($1::uuid[]) AND status = 'dead_letter'
         RETURNING id`,
        [lockedIds],
      )
      if (jobs.rowCount !== lockedIds.length) throw new Error('archive_precondition_changed')
      const inbound = await client.query<{ id: string }>(
        `UPDATE inbound_events AS e
         SET status = 'ignored',
             processed_at = COALESCE(e.processed_at, now())
         WHERE e.status = 'pending'
           AND EXISTS (
             SELECT 1
               FROM jobs j
              WHERE j.id = ANY($1::uuid[])
                AND NULLIF(j.payload->>'eventId', '') IS NOT NULL
                AND j.payload->>'eventId' = e.event_id
                AND (
                  NULLIF(j.payload->>'recordId', '') IS NULL
                  OR j.payload->>'recordId' = e.record_id
                )
           )
         RETURNING e.id`,
        [lockedIds],
      )
      const ignoredInbound = inbound.rowCount ?? 0
      let archivedOutbox = 0
      if (lockedOutboxIds.length > 0) {
        const outbox = await client.query<{ id: string }>(
          `UPDATE outbox_messages
           SET status = 'archived',
               processed_at = COALESCE(processed_at, now())
           WHERE id = ANY($1::uuid[]) AND status = 'dead_letter'
           RETURNING id`,
          [lockedOutboxIds],
        )
        if (recommendation !== 'remaining' && outbox.rowCount !== lockedOutboxIds.length) {
          throw new Error('archive_outbox_precondition_changed')
        }
        archivedOutbox = outbox.rowCount ?? 0
      }
      const remaining = await client.query<{ total: string }>(
        `SELECT count(*)::text AS total FROM jobs WHERE status = 'dead_letter'`,
      )
      await client.query('COMMIT')
      const remainingDeadLetters = Number(remaining.rows[0]?.total ?? 0)
      const applied = {
        ...report,
        archivedJobs: jobs.rowCount,
        expiredProgressDeliveries: recommendation === 'resolved_feishu_tasks' ? locked.rows.filter((row) => row.delivery_id !== null).length : 0,
        archivedOutbox,
        ignoredInbound,
        remainingDeadLetters,
        next: remainingDeadLetters === remainingIfArchived
          ? `Lower deploy/sync-health-baseline.json dead_letter_jobs to ${remainingDeadLetters}.`
          : 'Recount remaining dead letters before changing the sync-health baseline.',
      }
      const logDirectory = path.resolve('logs')
      await mkdir(logDirectory, { recursive: true })
      const logFile = path.join(logDirectory, `archive-dead-letters-${applied.generatedAt.replace(/[:.]/g, '-')}.json`)
      await writeFile(logFile, `${JSON.stringify({ ...applied, archivedJobIds: lockedIds }, null, 2)}\n`, 'utf8')
      console.info(JSON.stringify({ ...applied, logFile }))
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    }
  }
} finally {
  await client.end()
}
