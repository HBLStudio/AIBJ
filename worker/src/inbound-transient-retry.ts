type ReadJob = { job_type: string; payload: unknown }
type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown> }

const READ_JOB_TYPES = new Set(['feishu.quote.sync', 'feishu.new_quote.sync'])
const TRANSIENT_ERRORS = new Set(['Data not ready, please try again later', 'external_request_timeout', 'feishu_rate_limited'])

function payloadObject(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
}

export function isInboundReadJob(job: ReadJob) {
  const payload = payloadObject(job.payload)
  return READ_JOB_TYPES.has(job.job_type)
    && typeof payload.recordId === 'string' && payload.recordId.trim().length > 0
    && !payload.outboxId
    && (payload.action === undefined || payload.action === 'added' || payload.action === 'changed')
}

export function isTransientInboundReadFailure(job: ReadJob, message: string) {
  return isInboundReadJob(job) && TRANSIENT_ERRORS.has(message)
}

export function transientInboundRetryDelayMs(attempts: number, random = Math.random()) {
  const base = Math.min(15 * 60_000, 15_000 * 2 ** Math.min(6, Math.max(0, attempts - 1)))
  return Math.min(15 * 60_000, Math.round(base * (1 + Math.max(0, Math.min(1, random)) * 0.2)))
}

export async function deferSiblingInboundReads(
  db: Queryable, job: ReadJob & { id: string }, delayMs: number, message: string,
) {
  const payload = payloadObject(job.payload)
  await db.query(
    `UPDATE jobs
        SET available_at = GREATEST(available_at, now() + ($4 * interval '1 millisecond')),
            status = 'retrying', last_error = COALESCE(last_error, $6)
      WHERE job_type = $1 AND payload->>'recordId' = $2
        AND (payload->>'tableId') IS NOT DISTINCT FROM $3::text
        AND id <> $5 AND status IN ('pending', 'retrying')
        AND available_at <> 'infinity'::timestamptz
        AND (leased_until IS NULL OR leased_until < now())
        AND COALESCE(payload->>'outboxId', '') = ''
        AND COALESCE(payload->>'action', 'changed') IN ('added', 'changed')
        AND COALESCE(payload->>'reason', '') <> 'formula_refresh'`,
    [job.job_type, payload.recordId, payload.tableId ?? null, delayMs, job.id, message],
  )
}

export function inboundRateLimitDelayMs(error: unknown) {
  if (!error || typeof error !== 'object' || !('retryAfterMs' in error)) return 60_000
  const value = Number(error.retryAfterMs)
  return Number.isFinite(value) && value >= 0 ? Math.max(1000, value) : 60_000
}

// One application credential serves both business chains. Persist a conservative
// shared cooldown in the existing retry queue, so every worker sees it.
// Hashing record identity gives duplicates the same slot and spreads distinct records.
const rateSlotSql = (alias: string) => `((hashtextextended(
  COALESCE(${alias}.payload->>'tableId', ${alias}.job_type) || ':' || COALESCE(${alias}.payload->>'recordId',''), 0
) & 2147483647) % 5000) * interval '1 millisecond'`

export async function deferRateLimitedInboundReads(db: Queryable, jobId: string) {
  await db.query(
    `UPDATE jobs AS waiting
        SET available_at = GREATEST(waiting.available_at, cooling.until_at + ${rateSlotSql('waiting')}),
            status='retrying',
            last_error=COALESCE(waiting.last_error, 'feishu_rate_cooldown')
       FROM (SELECT max(available_at) AS until_at FROM jobs
              WHERE job_type IN ('feishu.quote.sync','feishu.new_quote.sync')
                AND status='retrying' AND last_error='feishu_rate_limited'
                AND available_at <> 'infinity'::timestamptz
                AND COALESCE(payload->>'outboxId','')=''
                AND COALESCE(payload->>'action','changed') IN ('added','changed')) AS cooling
      WHERE waiting.job_type IN ('feishu.quote.sync','feishu.new_quote.sync')
        AND waiting.id <> $1 AND waiting.status IN ('pending','retrying')
        AND (waiting.leased_until IS NULL OR waiting.leased_until < now())
        AND waiting.available_at <> 'infinity'::timestamptz
        AND COALESCE(waiting.payload->>'outboxId','')=''
        AND COALESCE(waiting.payload->>'action','changed') IN ('added','changed')
        AND COALESCE(waiting.payload->>'reason','') <> 'formula_refresh'`,
    [jobId],
  )
}

// New webhook events must honor an existing read cooldown for this record.
// The current job's own due time is already checked by the lease query.
export const TRANSIENT_INBOUND_COOLDOWN_SQL = `(NOT (
  queued_job.job_type IN ('feishu.quote.sync', 'feishu.new_quote.sync')
  AND COALESCE(queued_job.payload->>'outboxId', '') = ''
  AND COALESCE(queued_job.payload->>'action', 'changed') IN ('added', 'changed')
  AND EXISTS (
    SELECT 1 FROM jobs AS cooling_read
     WHERE cooling_read.job_type = queued_job.job_type
       AND cooling_read.payload->>'recordId' = queued_job.payload->>'recordId'
       AND (cooling_read.payload->>'tableId') IS NOT DISTINCT FROM (queued_job.payload->>'tableId')
       AND cooling_read.status = 'retrying'
       AND cooling_read.available_at <> 'infinity'::timestamptz
       AND (cooling_read.available_at > now() OR cooling_read.attempts > queued_job.attempts)
       AND cooling_read.last_error IN ('Data not ready, please try again later', 'external_request_timeout')
       AND COALESCE(cooling_read.payload->>'outboxId', '') = ''
       AND COALESCE(cooling_read.payload->>'action', 'changed') IN ('added', 'changed')
       AND cooling_read.id <> queued_job.id
  )
) AND NOT (
  queued_job.job_type IN ('feishu.quote.sync','feishu.new_quote.sync')
  AND COALESCE(queued_job.payload->>'outboxId','')=''
  AND COALESCE(queued_job.payload->>'action','changed') IN ('added','changed')
  AND EXISTS (
    SELECT 1 FROM jobs AS shared_rate
     WHERE shared_rate.job_type IN ('feishu.quote.sync','feishu.new_quote.sync')
       AND shared_rate.status='retrying'
       AND shared_rate.last_error='feishu_rate_limited'
       AND shared_rate.available_at <> 'infinity'::timestamptz
       AND shared_rate.available_at + ${rateSlotSql('queued_job')} > now()
       AND shared_rate.id <> queued_job.id
       AND COALESCE(shared_rate.payload->>'outboxId','')=''
       AND COALESCE(shared_rate.payload->>'action','changed') IN ('added','changed')
  )
))`
