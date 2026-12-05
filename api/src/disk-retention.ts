import type { Pool } from 'pg'

export const DISK_RETENTION_JOB_TYPE = 'ops.disk.retention'
export const DISK_RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000
export const DISK_RETENTION_AGE = '14 days'
const RETENTION_BATCH_SIZE = 500
const RETENTION_MAX_BATCHES = 40

export type DiskRetentionResult = {
  inboundPayloadsCleared: number
  completedJobsDeleted: number
  completedOutboxDeleted: number
}

type Queryable = { query: Pool['query'] }

type JobRow = {
  id: string
  status: string
  available_at: Date | string
  completed_at: Date | string | null
}

function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '23505')
}

async function runBatchedChange(
  pool: Queryable,
  sql: string,
  params: unknown[],
): Promise<number> {
  let total = 0
  for (let batch = 0; batch < RETENTION_MAX_BATCHES; batch += 1) {
    const result = await pool.query(sql, params)
    const count = result.rowCount ?? 0
    total += count
    if (count < RETENTION_BATCH_SIZE) break
  }
  return total
}

export async function applyDiskRetention(pool: Queryable): Promise<DiskRetentionResult> {
  const inboundPayloadsCleared = await runBatchedChange(
    pool,
    `WITH doomed AS (
       SELECT ctid
         FROM inbound_events
        WHERE status IN ('processed', 'failed', 'ignored')
          AND received_at < now() - $1::interval
          AND payload <> '{}'::jsonb
        LIMIT ${RETENTION_BATCH_SIZE}
     )
     UPDATE inbound_events AS events
        SET payload = '{}'::jsonb
       FROM doomed
      WHERE events.ctid = doomed.ctid`,
    [DISK_RETENTION_AGE],
  )
  const completedJobsDeleted = await runBatchedChange(
    pool,
    `WITH doomed AS (
       SELECT ctid
         FROM jobs
        WHERE status = 'completed'
          AND completed_at IS NOT NULL
          AND completed_at < now() - $1::interval
        LIMIT ${RETENTION_BATCH_SIZE}
     )
     DELETE FROM jobs
      WHERE ctid IN (SELECT ctid FROM doomed)`,
    [DISK_RETENTION_AGE],
  )
  const completedOutboxDeleted = await runBatchedChange(
    pool,
    `WITH doomed AS (
       SELECT ctid
         FROM outbox_messages
        WHERE status = 'completed'
          AND processed_at IS NOT NULL
          AND processed_at < now() - $1::interval
        LIMIT ${RETENTION_BATCH_SIZE}
     )
     DELETE FROM outbox_messages
      WHERE ctid IN (SELECT ctid FROM doomed)`,
    [DISK_RETENTION_AGE],
  )
  return { inboundPayloadsCleared, completedJobsDeleted, completedOutboxDeleted }
}

export type AuthRetentionResult = {
  expiredSessionsDeleted: number
  expiredOAuthStatesDeleted: number
}

export async function purgeExpiredAuthRecords(pool: Queryable): Promise<AuthRetentionResult> {
  const expiredSessionsDeleted = await runBatchedChange(
    pool,
    `WITH doomed AS (
       SELECT ctid
         FROM auth_sessions
        WHERE expires_at < now() - interval '1 day'
        LIMIT ${RETENTION_BATCH_SIZE}
     )
     DELETE FROM auth_sessions
      WHERE ctid IN (SELECT ctid FROM doomed)`,
    [],
  )
  const expiredOAuthStatesDeleted = await runBatchedChange(
    pool,
    `WITH doomed AS (
       SELECT ctid
         FROM oauth_states
        WHERE expires_at < now() - interval '1 hour'
        LIMIT ${RETENTION_BATCH_SIZE}
     )
     DELETE FROM oauth_states
      WHERE ctid IN (SELECT ctid FROM doomed)`,
    [],
  )
  return { expiredSessionsDeleted, expiredOAuthStatesDeleted }
}

async function insertDiskRetentionJob(pool: Queryable, availableAt: Date, trigger: 'schedule' | 'startup') {
  try {
    const inserted = await pool.query<{ id: string; status: string; available_at: Date }>(
      `INSERT INTO jobs (job_type, payload, available_at)
       VALUES ($1, $2::jsonb, $3)
       RETURNING id, status, available_at`,
      [DISK_RETENTION_JOB_TYPE, JSON.stringify({ trigger }), availableAt],
    )
    return inserted.rows[0] ?? null
  } catch (error) {
    // Unique index is optional (exclusive CREATE INDEX is blocked in blue-green).
    if (!isUniqueViolation(error)) throw error
    return null
  }
}

async function loadQueuedDiskRetention(pool: Queryable) {
  const result = await pool.query<JobRow>(
    `SELECT id, status, available_at, completed_at
     FROM jobs
     WHERE job_type = $1 AND status IN ('pending', 'retrying')
     ORDER BY available_at, created_at
     LIMIT 1`,
    [DISK_RETENTION_JOB_TYPE],
  )
  return result.rows[0] ?? null
}

async function loadRunningDiskRetention(pool: Queryable) {
  const result = await pool.query<JobRow>(
    `SELECT id, status, available_at, completed_at
     FROM jobs
     WHERE job_type = $1 AND status = 'running'
     ORDER BY created_at DESC
     LIMIT 1`,
    [DISK_RETENTION_JOB_TYPE],
  )
  return result.rows[0] ?? null
}

export async function scheduleNextDiskRetention(pool: Queryable, from = new Date()) {
  const queued = await loadQueuedDiskRetention(pool)
  if (queued) return queued
  const inserted = await insertDiskRetentionJob(pool, new Date(from.getTime() + DISK_RETENTION_INTERVAL_MS), 'schedule')
  return inserted ?? await loadQueuedDiskRetention(pool)
}

export async function persistDiskRetentionResult(pool: Queryable, jobId: string, result: DiskRetentionResult) {
  await pool.query(
    `UPDATE jobs
        SET payload = COALESCE(payload, '{}'::jsonb) || $2::jsonb
      WHERE id = $1`,
    [jobId, JSON.stringify({ lastResult: result })],
  )
}

export async function ensureDiskRetentionSchedule(pool: Queryable) {
  const queued = await loadQueuedDiskRetention(pool)
  if (queued) return queued
  const running = await loadRunningDiskRetention(pool)
  if (running) return running
  const lastCompleted = await pool.query<{ completed_at: Date | string | null }>(
    `SELECT completed_at
       FROM jobs
      WHERE job_type = $1 AND status = 'completed' AND completed_at IS NOT NULL
      ORDER BY completed_at DESC
      LIMIT 1`,
    [DISK_RETENTION_JOB_TYPE],
  )
  const completedAt = lastCompleted.rows[0]?.completed_at
  const completedTime = completedAt ? new Date(completedAt).getTime() : NaN
  const dueAt = Number.isFinite(completedTime) ? new Date(completedTime + DISK_RETENTION_INTERVAL_MS) : new Date()
  const availableAt = dueAt.getTime() > Date.now() ? dueAt : new Date()
  return insertDiskRetentionJob(pool, availableAt, 'startup')
}

export function parseDiskRetentionResult(value: unknown): DiskRetentionResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const asCount = (input: unknown) => (typeof input === 'number' && Number.isFinite(input) && input >= 0 ? input : 0)
  return {
    inboundPayloadsCleared: asCount(record.inboundPayloadsCleared),
    completedJobsDeleted: asCount(record.completedJobsDeleted),
    completedOutboxDeleted: asCount(record.completedOutboxDeleted),
  }
}
