import '../shared/load-env.js'
import { Client } from 'pg'
import { classifyDeadLetter, type DeadLetterRecommendation } from '../shared/dead-letter-recovery.js'
import { progressDate } from '../api/src/production-progress-rules.js'

const DEFAULT_LIMIT = 5_000
const MAX_LIMIT = 5_000
const MAX_GROUPS = 100
const MAX_SAMPLE_IDS = 5
const usage = 'usage: npm.cmd run db:audit-dead-letters -- [--limit <1-5000>]'

type DeadLetterRow = {
  id: string
  job_type: string
  error_summary: string | null
  quote_id: string | null
  outbox_id: string | null
  record_id: string | null
  event_id: string | null
  table_id: string | null
  quote_exists: boolean
  outbox_exists: boolean
  dead_lettered_at: Date | null
  progress_summary_date: string | null
  progress_delivery_status: string | null
  progress_first_send_attempt_at: Date | null
  progress_has_receipt: boolean
}

type RecoveryRecommendation = DeadLetterRecommendation

function parseLimit(args: string[]) {
  if (args.length === 0) return DEFAULT_LIMIT
  if (args.length !== 2 || args[0] !== '--limit' || !/^\d+$/.test(args[1]!)) throw new Error(`invalid_arguments; ${usage}`)
  const limit = Number(args[1])
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new Error(`limit_out_of_range; ${usage}`)
  return limit
}

function referenceState(row: DeadLetterRow) {
  const quote = row.quote_id ? (row.quote_exists ? 'quote_found' : 'quote_missing') : 'quote_absent'
  const outbox = row.outbox_id ? (row.outbox_exists ? 'outbox_found' : 'outbox_missing') : 'outbox_absent'
  const record = row.record_id ? 'record_present' : 'record_absent'
  return `${quote}:${outbox}:${record}`
}

function recoveryRecommendation(row: DeadLetterRow): RecoveryRecommendation {
  return classifyDeadLetter({
    jobType: row.job_type,
    errorSummary: row.error_summary,
    quoteExists: row.quote_exists,
    outboxExists: row.outbox_exists,
    recordId: row.record_id,
    progressSummaryDate: row.progress_summary_date,
    currentProgressDate: progressDate(),
    progressFirstSendAttempted: row.progress_first_send_attempt_at !== null,
    progressHasReceipt: row.progress_has_receipt,
    progressDeliveryStatus: row.progress_delivery_status,
  })
}

const limit = parseLimit(process.argv.slice(2))
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
try {
  const countResult = await client.query<{ total: string }>(
    `SELECT count(*)::text AS total FROM jobs WHERE status = 'dead_letter'`,
  )
  const total = Number(countResult.rows[0]?.total ?? 0)
  const rows = await client.query<DeadLetterRow>(
    `SELECT j.id,
            left(j.job_type, 120) AS job_type,
            COALESCE(NULLIF(left(j.last_error, 160), ''), 'unknown_error') AS error_summary,
            left(j.payload->>'quoteId', 100) AS quote_id,
            left(j.payload->>'outboxId', 100) AS outbox_id,
            left(j.payload->>'recordId', 100) AS record_id,
            left(j.payload->>'eventId', 100) AS event_id,
            left(j.payload->>'tableId', 100) AS table_id,
            (q.id IS NOT NULL) AS quote_exists,
            (o.id IS NOT NULL) AS outbox_exists,
            d.summary_date::text AS progress_summary_date,
            d.status AS progress_delivery_status,
            d.first_send_attempt_at AS progress_first_send_attempt_at,
            (d.message_id IS NOT NULL) AS progress_has_receipt,
            j.dead_lettered_at
     FROM jobs j
     LEFT JOIN quotes q ON q.id::text = j.payload->>'quoteId'
     LEFT JOIN outbox_messages o ON o.id::text = j.payload->>'outboxId'
     LEFT JOIN production_progress_deliveries d ON d.id::text = j.payload->>'deliveryId'
     WHERE j.status = 'dead_letter'
     ORDER BY j.dead_lettered_at DESC NULLS LAST, j.created_at DESC, j.id DESC
     LIMIT $1`,
    [limit],
  )

  const groups = new Map<string, {
    jobType: string
    errorSummary: string
    referenceState: string
    count: number
    sampleJobIds: string[]
    sampleRecordIds: string[]
    latestDeadLetteredAt: Date | null
    recommendation: RecoveryRecommendation
  }>()
  let missingQuote = 0
  let missingOutbox = 0
  let withoutReference = 0
  for (const row of rows.rows) {
    if (row.quote_id && !row.quote_exists) missingQuote += 1
    if (row.outbox_id && !row.outbox_exists) missingOutbox += 1
    if (!row.quote_id && !row.outbox_id && !row.record_id) withoutReference += 1
    const key = `${row.job_type}\u0000${row.error_summary ?? 'unknown_error'}\u0000${referenceState(row)}`
    const group = groups.get(key) ?? {
      jobType: row.job_type,
      errorSummary: row.error_summary ?? 'unknown_error',
      referenceState: referenceState(row),
      count: 0,
      sampleJobIds: [],
      sampleRecordIds: [],
      latestDeadLetteredAt: row.dead_lettered_at,
      recommendation: recoveryRecommendation(row),
    }
    group.count += 1
    if (group.sampleJobIds.length < MAX_SAMPLE_IDS) group.sampleJobIds.push(row.id)
    if (row.record_id && group.sampleRecordIds.length < MAX_SAMPLE_IDS) group.sampleRecordIds.push(row.record_id)
    if (row.dead_lettered_at && (!group.latestDeadLetteredAt || row.dead_lettered_at > group.latestDeadLetteredAt)) group.latestDeadLetteredAt = row.dead_lettered_at
    groups.set(key, group)
  }

  const orderedGroups = [...groups.values()].sort((left, right) => right.count - left.count || left.jobType.localeCompare(right.jobType) || left.errorSummary.localeCompare(right.errorSummary))
  console.info(JSON.stringify({
    generatedAt: new Date().toISOString(),
    mode: 'dry_run',
    total,
    inspected: rows.rowCount ?? rows.rows.length,
    limit,
    truncated: total > (rows.rowCount ?? rows.rows.length),
    missingQuote,
    missingOutbox,
    withoutReference,
    groupCount: orderedGroups.length,
    groups: orderedGroups.slice(0, MAX_GROUPS),
    groupsTruncated: orderedGroups.length > MAX_GROUPS,
    next: 'archive_or_ignore 组使用 npm.cmd run db:archive-dead-letters；其余组按错误摘要人工复核后再用受保护恢复/重试命令。',
  }))
} finally {
  await client.end()
}
