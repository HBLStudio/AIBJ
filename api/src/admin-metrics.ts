import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import {
  classifyDeadLetter,
  DEAD_LETTER_RECOMMENDATION_LABELS,
  isDeadLetterRetryable,
} from '../../shared/dead-letter-recovery.js'
import { jobErrorLabel, jobTypeLabel, publicRecordLabel } from '../../shared/job-labels.js'
import { DUE_QUEUE_JOB_SQL, residualInboundEventSql, summarizeOperationsHealth } from '../../shared/operations-health.js'
import { JOB_ID_RE, parseLimit, parsePage, requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { adminJobVisibleSql } from './test-record-admin-job-sql.js'
import { progressDate } from './production-progress-rules.js'

type StatusAggregate = {
  status: string
  count: string
  oldest_age_seconds: number | null
}

type DeadLetterAggregate = {
  job_type: string
  error_summary: string
  count: string
  oldest_dead_lettered_at: Date | null
  latest_dead_lettered_at: Date | null
}

function countOf(byStatus: Record<string, number>, ...keys: string[]) {
  return keys.reduce((sum, key) => sum + (byStatus[key] ?? 0), 0)
}

function aggregateStatuses(rows: StatusAggregate[]) {
  const byStatus: Record<string, number> = {}
  let oldestPendingAgeSeconds: number | null = null
  for (const row of rows) {
    byStatus[row.status] = Number(row.count)
    if (['pending', 'retrying', 'running'].includes(row.status) && row.oldest_age_seconds !== null) {
      oldestPendingAgeSeconds = oldestPendingAgeSeconds === null
        ? Number(row.oldest_age_seconds)
        : Math.max(oldestPendingAgeSeconds, Number(row.oldest_age_seconds))
    }
  }
  return { byStatus, oldestPendingAgeSeconds }
}

function recordHref(jobType: string, recordId: string | null) {
  const id = publicRecordLabel(recordId)
  if (!id) return null
  if (jobType.includes('labor') || jobType.includes('new_quote') || jobType.includes('contract')) {
    if (jobType.includes('contract')) return `/supplier-contracts/${encodeURIComponent(id)}`
    return `/labor-fee/${encodeURIComponent(id)}`
  }
  if (jobType.includes('quote')) return `/quotes/${encodeURIComponent(id)}`
  return null
}

export async function registerAdminMetricsRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/admin/metrics', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    try {
      const [jobs, dueJobs, outbox, inbound, deadLetterGroups, deadLetterLast24h, inboundLive, inboundResiduals] = await Promise.all([
        pool!.query<StatusAggregate>(`SELECT status, count(*)::text AS count, EXTRACT(EPOCH FROM (now() - min(created_at)))::int AS oldest_age_seconds FROM jobs GROUP BY status`),
        pool!.query<StatusAggregate>(
          `SELECT status, count(*)::text AS count, EXTRACT(EPOCH FROM (now() - min(created_at)))::int AS oldest_age_seconds
           FROM jobs
           WHERE status IN ('pending', 'retrying', 'running')
             AND ${DUE_QUEUE_JOB_SQL}
           GROUP BY status`,
        ),
        pool!.query<StatusAggregate>(`SELECT status, count(*)::text AS count, EXTRACT(EPOCH FROM (now() - min(created_at)))::int AS oldest_age_seconds FROM outbox_messages GROUP BY status`),
        pool!.query<StatusAggregate>(`SELECT status, count(*)::text AS count, EXTRACT(EPOCH FROM (now() - min(received_at)))::int AS oldest_age_seconds FROM inbound_events GROUP BY status`),
        pool!.query<DeadLetterAggregate>(
          `SELECT job_type, error_summary, count(*)::text AS count, min(dead_lettered_at) AS oldest_dead_lettered_at, max(dead_lettered_at) AS latest_dead_lettered_at
           FROM (
             SELECT job_type, COALESCE(NULLIF(left(last_error, 160), ''), 'unknown_error') AS error_summary, dead_lettered_at
             FROM jobs WHERE status = 'dead_letter' AND ${adminJobVisibleSql('jobs')}
           ) dead_letters
           GROUP BY job_type, error_summary
           ORDER BY count(*) DESC, max(dead_lettered_at) DESC NULLS LAST, min(dead_lettered_at) ASC NULLS LAST, job_type, error_summary
           LIMIT 20`,
        ),
        pool!.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM jobs WHERE status = 'dead_letter' AND dead_lettered_at >= now() - interval '24 hours'`,
        ),
        pool!.query<{ count: string; affected_records: string; retrying: string; not_ready: string; timed_out: string; other_errors: string; oldest_age_seconds: number | null }>(
          `SELECT count(*)::text AS count,
             count(DISTINCT (job_type, payload->>'appToken', payload->>'tableId', payload->>'recordId')) FILTER (WHERE NULLIF(payload->>'recordId', '') IS NOT NULL)::text AS affected_records,
             count(*) FILTER (WHERE status = 'retrying')::text AS retrying,
             count(*) FILTER (WHERE status = 'retrying' AND last_error = 'Data not ready, please try again later')::text AS not_ready,
             count(*) FILTER (WHERE status = 'retrying' AND last_error = 'external_request_timeout')::text AS timed_out,
             count(*) FILTER (WHERE status = 'retrying' AND COALESCE(last_error, '') NOT IN ('Data not ready, please try again later', 'external_request_timeout'))::text AS other_errors,
             EXTRACT(EPOCH FROM (now() - min(created_at)))::int AS oldest_age_seconds
           FROM jobs
           WHERE status IN ('pending', 'retrying', 'running')
             AND NULLIF(payload->>'eventId', '') IS NOT NULL
             AND ${DUE_QUEUE_JOB_SQL}`,
        ),
        pool!.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM inbound_events WHERE ${residualInboundEventSql()}`,
        ),
      ])
      const jobSummary = aggregateStatuses(jobs.rows)
      const dueSummary = aggregateStatuses(dueJobs.rows)
      const outboxSummary = aggregateStatuses(outbox.rows)
      const inboundSummary = aggregateStatuses(inbound.rows)
      const inboundPending = inboundSummary.byStatus.pending ?? 0
      const inboundLivePending = Number(inboundLive.rows[0]?.count ?? 0)
      const inboundResidual = Number(inboundResiduals.rows[0]?.count ?? 0)
      const activeJobs = countOf(dueSummary.byStatus, 'pending', 'retrying', 'running')
      const deadLetter = jobSummary.byStatus.dead_letter ?? 0
      const deadLetterLast24hCount = Number(deadLetterLast24h.rows[0]?.count ?? 0)
      return {
        generatedAt: new Date().toISOString(),
        health: summarizeOperationsHealth({
          activeJobs,
          oldestActiveAgeSeconds: dueSummary.oldestPendingAgeSeconds,
          deadLetter,
          deadLetterLast24h: deadLetterLast24hCount,
          inboundLivePending,
        }),
        queue: {
          pending: dueSummary.byStatus.pending ?? 0,
          retrying: dueSummary.byStatus.retrying ?? 0,
          running: dueSummary.byStatus.running ?? 0,
          active: activeJobs,
          oldestActiveAgeSeconds: dueSummary.oldestPendingAgeSeconds,
          deadLetter,
          deadLetterLast24h: deadLetterLast24hCount,
          completed: jobSummary.byStatus.completed ?? 0,
          archived: jobSummary.byStatus.archived ?? 0,
        },
        inbound: {
          pending: inboundPending,
          livePending: inboundLivePending,
          affectedRecords: Number(inboundLive.rows[0]?.affected_records ?? 0),
          retrying: Number(inboundLive.rows[0]?.retrying ?? 0),
          retryReasons: [
            { label: '飞书数据暂未就绪', count: Number(inboundLive.rows[0]?.not_ready ?? 0) },
            { label: '飞书请求超时', count: Number(inboundLive.rows[0]?.timed_out ?? 0) },
            { label: '其他读取或处理异常', count: Number(inboundLive.rows[0]?.other_errors ?? 0) },
          ].filter(reason => reason.count > 0),
          residual: inboundResidual,
          processed: inboundSummary.byStatus.processed ?? 0,
          ignored: inboundSummary.byStatus.ignored ?? 0,
          failed: inboundSummary.byStatus.failed ?? 0,
        },
        jobs: { ...jobSummary, oldestPendingAgeSeconds: dueSummary.oldestPendingAgeSeconds },
        outbox: outboxSummary,
        inboundEvents: inboundSummary,
        deadLetterGroups: deadLetterGroups.rows.map((row) => {
          const recommendation = classifyDeadLetter({ jobType: row.job_type, errorSummary: row.error_summary })
          return {
            jobType: row.job_type,
            jobTypeLabel: jobTypeLabel(row.job_type),
            errorSummary: row.error_summary,
            errorLabel: jobErrorLabel(row.error_summary),
            count: Number(row.count),
            oldestDeadLetteredAt: row.oldest_dead_lettered_at,
            latestDeadLetteredAt: row.latest_dead_lettered_at,
            recommendation,
            recommendationLabel: DEAD_LETTER_RECOMMENDATION_LABELS[recommendation],
            retryable: isDeadLetterRetryable(recommendation),
          }
        }),
      }
    } catch (error) {
      request.log.error({ err: error }, 'Admin metrics query failed')
      return reply.code(500).send({ error: 'admin_metrics_unavailable', requestId: request.id })
    }
  })

  app.get<{ Querystring: { limit?: string; page?: string } }>('/api/admin/dead-letter-jobs', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    try {
      const pageSize = parseLimit(request.query.limit)
      const requestedPage = parsePage(request.query.page)
      const count = await pool!.query<{ total: string }>(`SELECT count(*)::text AS total FROM jobs WHERE status = 'dead_letter' AND ${adminJobVisibleSql('jobs')}`)
      const total = Number(count.rows[0]?.total ?? 0)
      const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)))
      const result = await pool!.query<{
        id: string
        job_type: string
        attempts: number
        max_attempts: number
        last_error: string | null
        created_at: Date
        dead_lettered_at: Date | null
        outbox_id: string | null
        record_id: string | null
        quote_id: string | null
        quote_exists: boolean
        quote_record_id: string | null
        progress_summary_date: string | null
        progress_delivery_status: string | null
        progress_first_send_attempt_at: Date | null
        progress_has_receipt: boolean
        progress_recipient_label: string | null
        progress_item_count: number
        contact_sync_queued: boolean
      }>(
        `SELECT j.id, j.job_type, j.attempts, j.max_attempts, j.last_error, j.created_at, j.dead_lettered_at,
                j.payload->>'outboxId' AS outbox_id,
                left(j.payload->>'recordId', 100) AS record_id,
                left(j.payload->>'quoteId', 100) AS quote_id,
                (q.id IS NOT NULL) AS quote_exists,
                q.feishu_record_id AS quote_record_id,
                d.summary_date::text AS progress_summary_date,
                d.status AS progress_delivery_status,
                d.first_send_attempt_at AS progress_first_send_attempt_at,
                (d.message_id IS NOT NULL) AS progress_has_receipt,
                CASE WHEN d.recipient_type = 'chat_id' THEN '全部跟单汇总' ELSE
                  COALESCE((SELECT u.name FROM users u WHERE u.feishu_union_id = d.recipient_id LIMIT 1), '跟单员') END AS progress_recipient_label,
                (SELECT count(*)::int FROM production_progress_delivery_items i WHERE i.delivery_id = d.id) AS progress_item_count,
                EXISTS (SELECT 1 FROM jobs queued WHERE queued.job_type = 'feishu.contact.sync'
                  AND queued.status IN ('pending', 'retrying')) AS contact_sync_queued
         FROM jobs j
         LEFT JOIN quotes q ON q.id::text = j.payload->>'quoteId'
         LEFT JOIN production_progress_deliveries d ON d.id::text = j.payload->>'deliveryId'
         WHERE j.status = 'dead_letter' AND ${adminJobVisibleSql('j')}
         ORDER BY j.dead_lettered_at DESC NULLS LAST, j.created_at DESC, j.id DESC
         LIMIT $1 OFFSET $2`,
        [pageSize, (page - 1) * pageSize],
      )
      return {
        total,
        page,
        pageSize,
        jobs: result.rows.map((row) => {
          const recommendation = classifyDeadLetter({
            jobType: row.job_type,
            errorSummary: row.last_error,
            quoteExists: row.quote_exists,
            recordId: row.record_id,
            progressSummaryDate: row.progress_summary_date,
            currentProgressDate: progressDate(),
            progressFirstSendAttempted: row.progress_first_send_attempt_at !== null,
            progressHasReceipt: row.progress_has_receipt,
            progressDeliveryStatus: row.progress_delivery_status,
            contactSyncQueued: row.contact_sync_queued,
          })
          const recordId = publicRecordLabel(row.quote_record_id) ?? publicRecordLabel(row.record_id)
          return {
            id: row.id,
            jobType: row.job_type,
            jobTypeLabel: jobTypeLabel(row.job_type),
            attempts: row.attempts,
            maxAttempts: row.max_attempts,
            lastError: row.last_error,
            errorLabel: jobErrorLabel(row.last_error ?? ''),
            createdAt: row.created_at,
            deadLetteredAt: row.dead_lettered_at,
            outboxId: row.outbox_id,
            recordId,
            href: recordHref(row.job_type, recordId),
            recommendation,
            recommendationLabel: DEAD_LETTER_RECOMMENDATION_LABELS[recommendation],
            retryable: isDeadLetterRetryable(recommendation),
            progressRecipientLabel: row.progress_recipient_label,
            progressItemCount: row.progress_item_count,
          }
        }),
      }
    } catch (error) {
      request.log.error({ err: error }, 'Dead-letter job query failed')
      return reply.code(500).send({ error: 'dead_letter_jobs_unavailable', requestId: request.id })
    }
  })

  app.get<{ Params: { jobId: string } }>('/api/admin/jobs/:jobId', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    if (!JOB_ID_RE.test(request.params.jobId)) return reply.code(400).send({ error: 'job_id_invalid' })
    try {
      const result = await pool!.query<{ status: string; outbox_status: string | null }>(
        `SELECT j.status, o.status AS outbox_status
         FROM jobs j LEFT JOIN outbox_messages o ON o.id::text = j.payload->>'outboxId'
         WHERE j.id = $1::uuid AND ${adminJobVisibleSql('j')}`,
        [request.params.jobId],
      )
      const row = result.rows[0]
      if (!row) return reply.code(404).send({ error: 'job_not_found' })
      return { jobId: request.params.jobId, status: row.status, outboxStatus: row.outbox_status }
    } catch (error) {
      request.log.error({ err: error, jobId: request.params.jobId }, 'Admin job status query failed')
      return reply.code(500).send({ error: 'admin_job_status_unavailable', requestId: request.id })
    }
  })

  app.post<{ Params: { jobId: string } }>('/api/admin/jobs/:jobId/retry', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    if (!JOB_ID_RE.test(request.params.jobId)) return reply.code(400).send({ error: 'job_id_invalid' })
    const client = await pool!.connect()
    try {
      await client.query('BEGIN')
      const current = await client.query<{
        id: string
        job_type: string
        last_error: string | null
        outbox_id: string | null
        record_id: string | null
        quote_exists: boolean
        delivery_id: string | null
        contact_sync_queued: boolean
      }>(
        `SELECT j.id, j.job_type, j.last_error, j.payload->>'outboxId' AS outbox_id,
                j.payload->>'deliveryId' AS delivery_id,
                left(j.payload->>'recordId', 100) AS record_id,
                (q.id IS NOT NULL) AS quote_exists,
                EXISTS (SELECT 1 FROM jobs queued WHERE queued.job_type = 'feishu.contact.sync'
                  AND queued.status IN ('pending', 'retrying')) AS contact_sync_queued
         FROM jobs j
         LEFT JOIN quotes q ON q.id::text = j.payload->>'quoteId'
         WHERE j.id = $1 AND j.status = 'dead_letter'
         FOR UPDATE OF j`,
        [request.params.jobId],
      )
      const job = current.rows[0]
      if (!job) {
        await client.query('ROLLBACK')
        return reply.code(404).send({ error: 'dead_letter_job_not_found' })
      }
      // Lock every row that the retry may wait on before checking current scope.
      if (job.outbox_id) {
        await client.query('SELECT id FROM outbox_messages WHERE id::text = $1 FOR UPDATE', [job.outbox_id])
      }
      const delivery = job.delivery_id ? (await client.query<{
        summary_date: string
        status: string
        first_send_attempt_at: Date | null
        has_receipt: boolean
      }>(
        `SELECT summary_date::text AS summary_date, status, first_send_attempt_at, (message_id IS NOT NULL) AS has_receipt
         FROM production_progress_deliveries WHERE id::text = $1 FOR UPDATE`,
        [job.delivery_id],
      )).rows[0] : null
      const refreshedAccess = await requireSuperAdmin(request, config, client as unknown as Pool)
      if (refreshedAccess.status !== 200) {
        await client.query('ROLLBACK')
        return sendAdminAccessError(request, reply, refreshedAccess.status)
      }
      const visible = await client.query(
        `SELECT j.id FROM jobs j WHERE j.id = $1 AND ${adminJobVisibleSql('j')}`,
        [request.params.jobId],
      )
      if (!visible.rows.length) {
        await client.query('ROLLBACK')
        return reply.code(404).send({ error: 'dead_letter_job_not_found' })
      }
      const recommendation = classifyDeadLetter({
        jobType: job.job_type,
        errorSummary: job.last_error,
        quoteExists: job.quote_exists,
        recordId: job.record_id,
        progressSummaryDate: delivery?.summary_date,
        currentProgressDate: progressDate(),
        progressFirstSendAttempted: delivery ? delivery.first_send_attempt_at !== null : undefined,
        progressHasReceipt: delivery?.has_receipt,
        progressDeliveryStatus: delivery?.status,
        contactSyncQueued: job.contact_sync_queued,
      })
      if (!isDeadLetterRetryable(recommendation)) {
        await client.query('ROLLBACK')
        return reply.code(409).send({
          error: 'dead_letter_not_retryable',
          recommendation,
          recommendationLabel: DEAD_LETTER_RECOMMENDATION_LABELS[recommendation],
        })
      }
      const result = await client.query<{ id: string; outbox_id: string | null }>(
        `UPDATE jobs
         SET status = 'pending', attempts = 0, available_at = now(), leased_until = NULL,
             lease_owner = NULL, last_error = NULL, completed_at = NULL, dead_lettered_at = NULL
         WHERE id = $1 AND status = 'dead_letter'
         RETURNING id, payload->>'outboxId' AS outbox_id`,
        [request.params.jobId],
      )
      if (!result.rowCount) {
        await client.query('ROLLBACK')
        return reply.code(404).send({ error: 'dead_letter_job_not_found' })
      }
      const outboxId = result.rows[0]?.outbox_id
      if (outboxId) {
        const outboxResult = await client.query(
          `UPDATE outbox_messages SET status = 'pending', attempts = 0, available_at = now(), leased_until = NULL, last_error = NULL, processed_at = NULL
           WHERE id = $1 AND status = 'dead_letter'`,
          [outboxId],
        )
        if (outboxResult.rowCount !== 1) {
          await client.query('ROLLBACK')
          return reply.code(409).send({ error: 'dead_letter_outbox_not_retryable' })
        }
      }
      await client.query('COMMIT')
      return { retried: true, jobId: result.rows[0]!.id }
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, jobId: request.params.jobId }, 'Dead-letter retry rollback failed'))
      request.log.error({ err: error, jobId: request.params.jobId }, 'Dead-letter job retry failed')
      return reply.code(500).send({ error: 'dead_letter_job_retry_failed', requestId: request.id })
    } finally {
      client.release()
    }
  })
}
