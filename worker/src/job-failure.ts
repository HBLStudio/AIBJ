import type { PoolClient } from 'pg'
import { persistDeadLetterNotifications, persistRetryingNotification } from './retry-lifecycle.js'
import { shouldDeadLetter } from './retry-policy.js'
import { deferRateLimitedInboundReads, deferSiblingInboundReads, inboundRateLimitDelayMs, isTransientInboundReadFailure, transientInboundRetryDelayMs } from './inbound-transient-retry.js'
import { CONTACT_SYNC_JOB_TYPE, scheduleNextContactSync } from '../../api/src/contact-sync.js'
import { PROGRESS_DELIVERY_JOB } from '../../api/src/production-progress-targets.js'

type FailedJob = {
  id: string
  job_type: string
  payload: unknown
  attempts: number
  max_attempts: number
}

export type FailurePersistenceResult = {
  updated: boolean
  permanent: boolean
  deadLetter: boolean
  outboxUpdated: boolean
  notificationUpdated: boolean
}

const PERMANENT_ERROR_CODES = new Set([
  'RecordIdNotFound',
  'quote_feishu_record_missing',
  'quote_save_record_not_found',
  'labor_save_record_not_found',
  'labor_feishu_record_missing',
  'new_quote_update_record_not_found',
  'quote_audit_not_found',
  'quote_asset_missing',
  'pre_recognition_job_not_found',
  'pre_recognition_images_required',
  'feishu_quote_base_not_configured',
  'quote_not_found',
  'notification_not_found',
  'sync_record_not_found',
  'comment_not_found',
  'reference_table_not_registered',
  'reference_business_id_missing',
  'reference_sync_revision_invalid',
  'access_request_not_found',
  'access_request_user_or_role_missing',
  'progress_delivery_receipt_uncertain',
])

const FEISHU_DNS_RETRY_MINUTES: Record<string, readonly number[]> = {
  [PROGRESS_DELIVERY_JOB]: [1, 3, 7, 12, 20],
  [CONTACT_SYNC_JOB_TYPE]: [2, 10, 30, 60, 120],
}

function feishuDnsRetry(job: FailedJob, error: unknown) {
  const schedule = FEISHU_DNS_RETRY_MINUTES[job.job_type]
  if (!schedule || !(error instanceof TypeError) || error.message !== 'fetch failed') return null
  const cause = error.cause
  if (!cause || typeof cause !== 'object' || !('code' in cause) || !('hostname' in cause)
    || (cause.code !== 'ENOTFOUND' && cause.code !== 'EAI_AGAIN') || cause.hostname !== 'open.feishu.cn') return null
  const minutes = schedule[Math.min(schedule.length, Math.max(1, job.attempts)) - 1]!
  return { message: 'feishu_dns_unavailable', delayMs: minutes * 60_000 + Math.floor(Math.random() * 5000) }
}

export function isPermanentJobError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return PERMANENT_ERROR_CODES.has(message)
    || message.startsWith('job_payload_invalid:')
    || message.endsWith('_id_missing')
    || message.endsWith('_identity_missing')
    || message.endsWith('_action_invalid')
    || message.startsWith('No handler registered for job type:')
}

function readPayloadString(payload: unknown, key: string) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export async function persistJobFailure(client: Pick<PoolClient, 'query'>, job: FailedJob, error: unknown, workerId: string): Promise<FailurePersistenceResult> {
  const dns = feishuDnsRetry(job, error)
  const message = dns?.message ?? (error instanceof Error ? error.message : (typeof error === 'string' ? error : 'job_failed'))
  const permanent = isPermanentJobError(error)
  const transientRead = isTransientInboundReadFailure(job, message)
  const rateLimited = transientRead && message === 'feishu_rate_limited'
  const rateLimitWaitMs = message === 'feishu_rate_limited' ? inboundRateLimitDelayMs(error) : 0
  const deadLetter = !transientRead && shouldDeadLetter(job.attempts, permanent, job.max_attempts)
  const delayMs = dns?.delayMs ?? (transientRead
    ? Math.max(transientInboundRetryDelayMs(job.attempts), rateLimitWaitMs)
    : Math.max(rateLimitWaitMs, Math.min(15 * 60_000, 1_000 * 2 ** Math.max(0, job.attempts - 1))))
  const outboxId = readPayloadString(job.payload, 'outboxId')
  const notificationId = readPayloadString(job.payload, 'notificationId')
  await client.query('BEGIN')
  try {
    if (rateLimited) await client.query("SELECT pg_advisory_xact_lock(hashtextextended('feishu:inbound:rate-limit', 0))")
    const update = await client.query(
      `UPDATE jobs
       SET status = $3,
           available_at = now() + ($4 * interval '1 millisecond'),
           leased_until = NULL,
           lease_owner = NULL,
           last_error = $2,
           dead_lettered_at = CASE WHEN $3 = 'dead_letter' THEN now() ELSE dead_lettered_at END
      WHERE id = $1 AND lease_owner = $5`,
      [job.id, message.slice(0, 2_000), deadLetter ? 'dead_letter' : 'retrying', deadLetter ? 0 : delayMs, workerId],
    )
    if (update.rowCount !== 1) {
      await client.query('ROLLBACK')
      return { updated: false, permanent, deadLetter, outboxUpdated: false, notificationUpdated: false }
    }
    if (deadLetter && job.job_type === CONTACT_SYNC_JOB_TYPE) await scheduleNextContactSync(client)
    if (rateLimited) await deferRateLimitedInboundReads(client, job.id)
    else if (transientRead) await deferSiblingInboundReads(client, job, delayMs, message)

    let outboxUpdated = true
    if (outboxId) {
      const outbox = await client.query(
        `UPDATE outbox_messages
         SET status = $2,
             last_error = $3,
             processed_at = CASE WHEN $2 = 'dead_letter' THEN now() ELSE NULL END
         WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`,
        [outboxId, deadLetter ? 'dead_letter' : 'retrying', message.slice(0, 2_000)],
      )
      outboxUpdated = outbox.rowCount === 1
    }

    let notificationUpdated = true
    if (job.job_type.startsWith('feishu.notification.') && notificationId) {
      const notification = await client.query(
        `UPDATE notifications
         SET feishu_status = $2
         WHERE id = $1`,
        [notificationId, deadLetter ? 'failed' : 'retrying'],
      )
      notificationUpdated = notification.rowCount === 1
    }

    const eventId = readPayloadString(job.payload, 'eventId')
    if (eventId) {
      const recordId = readPayloadString(job.payload, 'recordId')
      const tableId = readPayloadString(job.payload, 'tableId')
      if (tableId && recordId) {
        await client.query(
          `UPDATE inbound_events
           SET attempts = attempts + 1,
               status = CASE WHEN $4 THEN 'failed' ELSE status END,
               processed_at = CASE WHEN $4 THEN now() ELSE processed_at END
           WHERE event_id = $1 AND table_id = $2 AND record_id = $3`,
          [eventId, tableId, recordId, deadLetter],
        )
      } else if (recordId) {
        await client.query(
          `UPDATE inbound_events
           SET attempts = attempts + 1,
               status = CASE WHEN $3 THEN 'failed' ELSE status END,
               processed_at = CASE WHEN $3 THEN now() ELSE processed_at END
           WHERE event_id = $1 AND record_id = $2`,
          [eventId, recordId, deadLetter],
        )
      } else {
        await client.query(
          `UPDATE inbound_events
           SET attempts = attempts + 1,
               status = CASE WHEN $2 THEN 'failed' ELSE status END,
               processed_at = CASE WHEN $2 THEN now() ELSE processed_at END
           WHERE event_id = $1`,
          [eventId, deadLetter],
        )
      }
    }
    await client.query('SAVEPOINT failure_notification')
    try {
      if (deadLetter) await persistDeadLetterNotifications(client, job, message)
      else await persistRetryingNotification(client, job, message)
      // Notification helpers intentionally swallow errors. PostgreSQL still aborts
      // the transaction; this probe detects that state before COMMIT can roll back.
      await client.query('SELECT 1')
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT failure_notification')
    }
    await client.query('RELEASE SAVEPOINT failure_notification')
    await client.query('COMMIT')
    return { updated: true, permanent, deadLetter, outboxUpdated, notificationUpdated }
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // Keep the original database error for the outer retry/recovery path.
    }
    throw error
  }
}
