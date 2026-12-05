import '../../shared/load-env.js'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { loadConfig } from '../../shared/config.js'
import { createDbPool } from '../../shared/db.js'
import type { Pool } from 'pg'
import { createLogger } from '../../shared/logger.js'
import { persistJobFailure } from './job-failure.js'
import { releaseUnstartedJobLease } from './job-lease.js'
import { withJobExecutionLock } from './job-execution-lock.js'
import { startJobLeaseHeartbeat } from './job-lease-heartbeat.js'
import { notifyRetrySucceeded } from './retry-lifecycle.js'
import { jobLeasePrioritySql } from './job-priority.js'
import { handleJob, type Job } from './job-handlers.js'
import { finalizeInboundJobSyncRecord } from '../../api/src/feishu-sync-events.js'
import { ensureContactSyncSchedule } from '../../api/src/contact-sync.js'
import { ensureSupplierDuplicateSchedule } from '../../api/src/supplier-roster-duplicates.js'
import { progressScheduleMaintainer } from '../../api/src/production-progress-schedule.js'
import { productionProgressActivation } from './production-progress-activation.js'
import { ensureDiskRetentionSchedule } from '../../api/src/disk-retention.js'
import { dispatchSupplierCollaborationOutbox, enqueueCollaborationFollowerUpdates, loadCollaborationConfig } from '../../api/src/supplier-collaboration-outbox.js'
import { pushCollaborationPersonnel } from '../../api/src/supplier-collaboration-personnel.js'
import { TRANSIENT_INBOUND_COOLDOWN_SQL } from './inbound-transient-retry.js'
import { COMMENT_WITHDRAWAL_READY_SQL } from './notification-jobs.js'
import { recoverTransientInboundReads } from './inbound-transient-recovery.js'
import { installRuntimeLifecycle } from '../../shared/runtime-lifecycle.js'

if (process.env.AIBJ_TEST_MODE === '1' || process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) {
  throw new Error('Worker entrypoint cannot start in a test process.')
}

const runtime = installRuntimeLifecycle('worker')
const startupPools: Pool[] = []
let workerStarted = false
let startupStopReason: string | null = null

async function startWorker() {
  runtime.phase('configuration')
  const config = loadConfig()
  if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required for the worker.')

  const workerId = `${process.env.COMPUTERNAME ?? 'aibj'}-${process.pid}-${randomUUID()}`
  const log = createLogger('worker', { workerId })
  const workerConcurrency = config.WORKER_CONCURRENCY
  const pool: Pool = createDbPool(config.DATABASE_URL, Math.min(config.DB_POOL_MAX, Math.max(4, workerConcurrency + 2)))
  startupPools.push(pool)
  runtime.watchPool(pool, 'business')
  // Session locks stay held during delivery; reserve them outside the business pool.
  const notificationLockPool: Pool = createDbPool(config.DATABASE_URL, Math.min(config.DB_POOL_MAX, workerConcurrency))
  startupPools.push(notificationLockPool)
  runtime.watchPool(notificationLockPool, 'notification-lock')
  const workerStopFile = config.WORKER_STOP_FILE
  const workerReadyFile = config.WORKER_READY_FILE
  let stopping = false
  const inFlight = new Set<Promise<unknown>>()
  const progressRelease = config.AIBJ_RELEASE_ID
  const isProgressActive = process.platform === 'win32' && config.NODE_ENV === 'production' && progressRelease && workerReadyFile
    ? productionProgressActivation(process.cwd(), progressRelease, process.pid)
    : undefined
  const maintainProgressSchedule = progressScheduleMaintainer(pool, config, 60000, isProgressActive)
  const collaborationConfig = loadCollaborationConfig(config)
  let nextPersonnelSyncAt = 0
  let heartbeatTimer: NodeJS.Timeout | null = null

  function stopRequested() {
    if (!workerStopFile || !existsSync(workerStopFile)) return false
    try {
      return readFileSync(workerStopFile, 'utf8').trim() === String(process.pid)
    } catch {
      return false
    }
  }

  async function cleanup(label: string, action: () => Promise<void>) {
    try {
      await action()
    } catch (error) {
      runtime.cleanupFailed(label, error)
    }
  }

  function markWorkerReady() {
    if (!workerReadyFile) return
    const updateReadyHeartbeat = () => {
      const candidatePath = `${workerReadyFile}.${process.pid}.tmp`
      writeFileSync(candidatePath, String(process.pid), { encoding: 'ascii' })
      renameSync(candidatePath, workerReadyFile)
    }
    updateReadyHeartbeat()
    heartbeatTimer = setInterval(() => {
      if (stopping) return
      try {
        updateReadyHeartbeat()
      } catch (error) {
        log.warn('Worker heartbeat update failed', { err: error })
      }
    }, 15_000)
    heartbeatTimer.unref?.()
  }

  function clearWorkerReady() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    if (!workerReadyFile || !existsSync(workerReadyFile)) return
    try {
      if (readFileSync(workerReadyFile, 'utf8').trim() === String(process.pid)) unlinkSync(workerReadyFile)
    } catch (error) {
      log.warn('Worker ready file cleanup failed', { err: error })
    }
  }

  async function leaseJob(): Promise<Job | null> {
    const result = await pool.query<Job>(
      `WITH candidate AS (
       SELECT id
         FROM jobs AS queued_job
         WHERE available_at <= now()
           AND (
             status IN ('pending', 'retrying')
             OR (status = 'running' AND leased_until IS NOT NULL AND leased_until < now())
           )
           AND (leased_until IS NULL OR leased_until < now())
           AND ${TRANSIENT_INBOUND_COOLDOWN_SQL}
           AND ${COMMENT_WITHDRAWAL_READY_SQL}
           -- One Feishu record must have at most one active read/apply cycle.
           -- The handler keeps the record advisory lock while waiting for Feishu;
           -- withholding duplicate leases here prevents lock-wait statement
           -- timeouts and lets the successful job coalesce its siblings.
           AND NOT (
             queued_job.job_type IN ('feishu.production_order.sync', 'feishu.new_quote.sync', 'feishu.quote.sync')
             AND EXISTS (
               SELECT 1
                 FROM jobs AS active_sync
                WHERE active_sync.status = 'running'
                  AND active_sync.leased_until > now()
                  AND active_sync.id <> queued_job.id
                  AND active_sync.job_type = queued_job.job_type
                  AND active_sync.payload->>'recordId' = queued_job.payload->>'recordId'
             )
           )
         -- Business writes must not wait behind a burst of low-urgency reference updates.
         -- Keep reference sync ahead of miscellaneous jobs, while preserving FIFO within each tier.
         -- Live 识别中 inbound sync is boosted ahead of save-record so recognition is not starved.
         -- Recognition timeouts share the inbound-sync tier so a burst cannot starve quote.sync.
         ORDER BY ${jobLeasePrioritySql()},
                  available_at, created_at, id
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE jobs AS job
       SET status = 'running',
           attempts = job.attempts + 1,
           leased_until = now() + ($1 * interval '1 millisecond'),
           lease_owner = $2,
           last_error = NULL
       FROM candidate
       WHERE job.id = candidate.id
       RETURNING job.id, job.job_type, job.payload, job.attempts, job.max_attempts`,
      [config.JOB_LEASE_MS, workerId],
    )
    return result.rows[0] ?? null
  }

  async function finishJob(job: Job) {
    const result = await pool.query(
      `UPDATE jobs
       SET status = 'completed', completed_at = now(), leased_until = NULL, lease_owner = NULL
       WHERE id = $1 AND lease_owner = $2 AND status = 'running'`,
      [job.id, workerId],
    )
    return result.rowCount === 1
  }

  async function failJob(job: Job, error: unknown) {
    const client = await pool.connect()
    let discard = false
    const onError = () => { discard = true }
    client.on?.('error', onError)
    try {
      const result = await persistJobFailure(client, job, error, workerId)
      if (result.updated && (!result.outboxUpdated || !result.notificationUpdated)) {
        log.warn('Worker failure state has a missing related record', {
          jobId: job.id,
          jobType: job.job_type,
          outboxUpdated: result.outboxUpdated,
          notificationUpdated: result.notificationUpdated,
        })
      }
      if (result.permanent) {
        log.warn('Worker job failure classified as permanent', {
          jobId: job.id,
          jobType: job.job_type,
          attempt: job.attempts,
        })
      }
      if (result.updated) {
        try {
          await finalizeInboundJobSyncRecord(pool, job, result.deadLetter ? 'failed' : 'retrying', error)
        } catch (finalizeError) {
          log.warn('Feishu sync record finalize failed', { err: finalizeError, jobId: job.id, jobType: job.job_type })
        }
      }
    } catch (persistError) {
      discard = true
      throw persistError
    } finally {
      client.removeListener?.('error', onError)
      client.release(discard)
    }
  }

  async function renewLease(job: Job) {
    const result = await pool.query(
      `UPDATE jobs SET leased_until = now() + ($3 * interval '1 millisecond')
       WHERE id = $1 AND lease_owner = $2 AND status = 'running'`,
      [job.id, workerId, config.JOB_LEASE_MS],
    )
    return result.rowCount === 1
  }

  async function poll(): Promise<boolean> {
    if (stopRequested()) return false
    const job = await leaseJob()
    if (!job) return false
    if (stopRequested()) {
      const released = await releaseUnstartedJobLease(pool, job.id, workerId)
      if (!released) log.warn('Worker could not release an unstarted leased job', { jobId: job.id, jobType: job.job_type })
      return false
    }
    const stopLeaseHeartbeat = startJobLeaseHeartbeat(
      config.JOB_LEASE_MS,
      () => renewLease(job),
      (error) => log.error('Worker lease renewal failed', error, { jobId: job.id, jobType: job.job_type }),
      () => log.warn('Worker lease ownership lost', { jobId: job.id, jobType: job.job_type }),
    )
    try {
      const executed = await withJobExecutionLock(notificationLockPool, job, () => handleJob(pool, config, job, log))
      if (!executed) {
        await releaseUnstartedJobLease(pool, job.id, workerId, 1_000)
        log.info('Notification delivery deferred while another worker is executing it', { jobId: job.id, jobType: job.job_type })
        return true
      }
      if (await finishJob(job)) {
        await notifyRetrySucceeded(pool, job)
        log.info('Job completed', { jobId: job.id, jobType: job.job_type, attempt: job.attempts })
      } else {
        log.warn('Worker job completion skipped because lease was lost', { jobId: job.id, jobType: job.job_type, attempt: job.attempts })
      }
    } catch (error) {
      try {
        await failJob(job, error)
      } catch (updateError) {
        log.error('Job failure state update failed', updateError, { jobId: job.id, jobType: job.job_type })
      }
      log.error('Worker job failed', error, { jobId: job.id, jobType: job.job_type, attempt: job.attempts })
    } finally {
      stopLeaseHeartbeat()
    }
    return true
  }

  async function idleWait() {
    const waitUntil = Date.now() + config.WORKER_POLL_INTERVAL_MS
    while (!stopping && Date.now() < waitUntil) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, Math.max(1, waitUntil - Date.now()))))
      if (stopRequested()) break
    }
  }

  async function workerSlot() {
    while (!stopping) {
      if (stopRequested()) {
        await shutdown('control-file')
        break
      }
      const run = (async () => {
        await maintainProgressSchedule().catch(error => log.warn('Production progress schedule recovery failed', { err: error }))
        return poll()
      })().catch((error) => {
        log.error('Worker poll failed', error)
        return false
      })
      inFlight.add(run)
      let processed = false
      try {
        processed = await run
      } finally {
        inFlight.delete(run)
      }
      if (!processed && !stopping) await idleWait()
    }
  }

  // Isolate SRM collaboration sync from business job slots so slow/down SRM
  // endpoints never starve Feishu/notification jobs or multiply outbox scans.
  async function collaborationLoop() {
    if (!collaborationConfig) return
    while (!stopping) {
      if (stopRequested()) {
        await shutdown('control-file')
        break
      }
      const run = (async () => {
        if (Date.now() >= nextPersonnelSyncAt) {
          nextPersonnelSyncAt = Date.now() + 30_000
          await pushCollaborationPersonnel(pool, collaborationConfig).catch(error =>
            log.warn('Supplier collaboration personnel sync failed', { err: error }),
          )
          await enqueueCollaborationFollowerUpdates(pool, collaborationConfig).catch(error =>
            log.warn('Supplier collaboration follower updates failed', { err: error }),
          )
        }
        const dispatch = await dispatchSupplierCollaborationOutbox(pool, collaborationConfig).catch(error => {
          log.warn('Supplier collaboration outbox dispatch failed', { err: error })
          return { processed: 0, sent: 0, failed: 0 }
        })
        return dispatch.processed > 0 && dispatch.sent > 0
      })()
      inFlight.add(run)
      let drainedMore = false
      try {
        drainedMore = await run
      } finally {
        inFlight.delete(run)
      }
      if (!drainedMore && !stopping) await idleWait()
    }
  }

  async function loop() {
    await Promise.all([
      ...Array.from({ length: workerConcurrency }, () => workerSlot()),
      ...(collaborationConfig ? [collaborationLoop()] : []),
    ])
  }

  async function shutdown(signal: string) {
    if (stopping) return
    stopping = true
    runtime.stopping(signal)
    log.info('Shutting down worker', { signal, inFlight: inFlight.size })
    clearWorkerReady()
    await cleanup('Worker poll shutdown failed', async () => { await Promise.all([...inFlight]) })
    await cleanup('Worker notification lock pool shutdown failed', async () => { await notificationLockPool.end() })
    await cleanup('Worker database pool shutdown failed', async () => { await pool.end() })
    runtime.stopped()
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
    if (!workerStarted) startupStopReason = signal
    else void shutdown(signal)
  })

  runtime.phase('database-probe')
  await pool.query('SELECT 1')
  runtime.phase('schedules')
  try {
    const recovered = await recoverTransientInboundReads(pool)
    if (recovered.length) log.info('Temporary inbound read failures requeued with audit', { recovered: recovered.length })
  } catch (error) {
    log.warn('Temporary inbound read recovery failed', { err: error })
  }
  try {
    await ensureContactSyncSchedule(pool)
  } catch (error) {
    log.warn('Contact sync schedule ensure failed', { err: error })
  }
  try {
    await ensureDiskRetentionSchedule(pool)
  } catch (error) {
    log.warn('Disk retention schedule ensure failed', { err: error })
  }
  log.info('Worker started', { concurrency: workerConcurrency, pollIntervalMs: config.WORKER_POLL_INTERVAL_MS })
  try {
    await ensureSupplierDuplicateSchedule(pool)
  } catch (error) {
    log.warn('Supplier duplicate schedule ensure failed', { err: error })
  }
  try {
    await maintainProgressSchedule()
  } catch (error) {
    log.warn('Production progress schedule ensure failed', { err: error })
  }
  if (startupStopReason) { await shutdown(startupStopReason); return }
  markWorkerReady()
  workerStarted = true
  runtime.ready()
  await loop()
}

try {
  await startWorker()
} catch (error) {
  if (workerStarted) runtime.fatal(error)
  runtime.startupFailed(error)
  for (const pool of startupPools) {
    try { await pool.end() }
    catch (cleanupError) { runtime.cleanupFailed('startup-pool', cleanupError) }
  }
}
