import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { finalizeInboundJobSyncRecord } from '../../api/src/feishu-sync-events.js'
import { markPreRecognitionJobFailed, markPreRecognitionRecordFailed, pushPreRecognitionToFeishu, syncPreRecognitionFromFeishu } from '../../api/src/pre-recognition.js'
import { completeSiblingInboundSyncJobs } from './inbound-sync-coalesce.js'
import { isPermanentJobError } from './job-failure.js'
import { optionalPayloadString, requiredPayloadString } from './job-payload.js'

type PreRecognitionJob = {
  id: string
  attempts: number
  max_attempts: number
  payload: Record<string, unknown>
}

const COMPLETE_OUTBOX_SQL = `UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`

export async function handlePreRecognitionCreateJob(pool: Pool, config: AppConfig, job: PreRecognitionJob) {
  const jobId = requiredPayloadString(job.payload, 'jobId', 'pre_recognition_job_id_missing')
  try {
    await pushPreRecognitionToFeishu(pool, config, jobId)
  } catch (error) {
    const lastAttempt = isPermanentJobError(error) || job.attempts >= job.max_attempts
    await markPreRecognitionJobFailed(pool, jobId, error, lastAttempt)
    throw error
  }
  const outboxId = optionalPayloadString(job.payload, 'outboxId')
  if (outboxId) await pool.query(COMPLETE_OUTBOX_SQL, [outboxId])
}

export async function handlePreRecognitionSyncJob(pool: Pool, config: AppConfig, job: PreRecognitionJob) {
  const eventId = requiredPayloadString(job.payload, 'eventId', 'pre_recognition_sync_event_identity_missing')
  const tableId = requiredPayloadString(job.payload, 'tableId', 'pre_recognition_sync_table_id_missing')
  const recordId = requiredPayloadString(job.payload, 'recordId', 'pre_recognition_sync_record_id_missing')
  const action = optionalPayloadString(job.payload, 'action')
  if (action !== undefined && action !== 'changed' && action !== 'deleted' && action !== 'added') {
    throw new Error('pre_recognition_sync_action_invalid')
  }
  const coalescedBefore = new Date()
  try {
    if (action !== 'deleted') await syncPreRecognitionFromFeishu(pool, config, recordId, eventId)
    else await markPreRecognitionRecordFailed(pool, recordId, new Error('pre_recognition_record_deleted'), true)
  } catch (error) {
    const lastAttempt = isPermanentJobError(error) || job.attempts >= job.max_attempts
    await markPreRecognitionRecordFailed(pool, recordId, error, lastAttempt)
    throw error
  }
  await pool.query(
    `UPDATE inbound_events SET status = 'processed', processed_at = now(), attempts = attempts + 1 WHERE event_id = $1 AND table_id = $2 AND record_id = $3`,
    [eventId, tableId, recordId],
  )
  await finalizeInboundJobSyncRecord(pool, { job_type: 'feishu.pre_recognition.sync', payload: job.payload }, 'succeeded')
  if (action === 'deleted') return
  const siblings = await completeSiblingInboundSyncJobs(pool, {
    jobId: job.id,
    jobType: 'feishu.pre_recognition.sync',
    recordId,
    createdBefore: coalescedBefore,
    skipDeleted: true,
  })
  for (const sibling of siblings) {
    await finalizeInboundJobSyncRecord(pool, { job_type: 'feishu.pre_recognition.sync', payload: sibling.payload }, 'succeeded')
  }
}
