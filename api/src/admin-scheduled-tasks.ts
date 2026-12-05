import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { CONTACT_SYNC_JOB_TYPE, loadContactSyncStatus, type ContactSyncResult } from './contact-sync.js'
import { DISK_RETENTION_JOB_TYPE } from './disk-retention.js'
import { PROGRESS_SUMMARY_JOB, progressConfigured } from './production-progress-schedule.js'
import { SUPPLIER_DUPLICATE_JOB } from './supplier-roster-duplicates.js'

type ScheduledJobRow = {
  job_type: string
  status: string
  available_at: Date | string
  completed_at: Date | string | null
  last_error: string | null
  payload: unknown
  created_at: Date | string
}

export type ScheduledTaskSummary = {
  key: string
  jobType: string
  label: string
  description: string
  schedule: string
  enabled: boolean
  status: string
  running: boolean
  lastRunAt: string | null
  nextRunAt: string | null
  lastError: string | null
  resultSummary: string | null
  canTrigger: boolean
}

const LIVE_STATUSES = new Set(['pending', 'retrying', 'running'])

function isoValue(value: Date | string | null | undefined) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function formatContactSummary(result: ContactSyncResult | null) {
  if (!result) return null
  const changes = [
    result.hired ? `新增 ${result.hired} 人` : null,
    result.restored ? `恢复 ${result.restored} 人` : null,
    result.departed ? `离职 ${result.departed} 人` : null,
    result.updated ? `更新 ${result.updated} 人` : null,
  ].filter(Boolean)
  return changes.length ? `在职 ${result.employed} 人 · ${changes.join(' · ')}` : `在职 ${result.employed} 人 · 无人员变动`
}

function formatDiskRetentionSummary(payload: unknown) {
  if (!isObject(payload) || !isObject(payload.lastResult)) return null
  const r = payload.lastResult
  const cleared = typeof r.inboundPayloadsCleared === 'number' ? r.inboundPayloadsCleared : 0
  const jobs = typeof r.completedJobsDeleted === 'number' ? r.completedJobsDeleted : 0
  const outbox = typeof r.completedOutboxDeleted === 'number' ? r.completedOutboxDeleted : 0
  return `清理入站载荷 ${cleared} 条 · 完成任务 ${jobs} 条 · 外发记录 ${outbox} 条`
}

function summarizeGenericTask(
  meta: { key: string; jobType: string; label: string; description: string; schedule: string; enabled: boolean },
  rows: ScheduledJobRow[],
  formatResult?: (payload: unknown) => string | null,
): ScheduledTaskSummary {
  const list = rows.filter((row) => row.job_type === meta.jobType)
  const live = list.find((row) => LIVE_STATUSES.has(row.status))
  const finished = list.find((row) => row.status === 'completed' || row.status === 'dead_letter')
  return {
    ...meta,
    status: !meta.enabled ? 'disabled' : (live?.status ?? finished?.status ?? 'idle'),
    running: live?.status === 'running' || live?.status === 'retrying',
    lastRunAt: isoValue(finished?.completed_at) ?? isoValue(finished?.created_at),
    nextRunAt: live ? isoValue(live.available_at) : null,
    lastError: finished?.status === 'dead_letter' ? (finished.last_error ?? 'task_failed') : null,
    resultSummary: finished?.status === 'completed' && formatResult ? formatResult(finished.payload) : null,
    canTrigger: false,
  }
}

export async function registerAdminScheduledTaskRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/admin/scheduled-tasks', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    if (!pool) return reply.code(503).send({ error: 'scheduled_tasks_unavailable', requestId: request.id })
    try {
      const trackedTypes = [DISK_RETENTION_JOB_TYPE, PROGRESS_SUMMARY_JOB, SUPPLIER_DUPLICATE_JOB]
      const [contactSync, jobsResult] = await Promise.all([
        loadContactSyncStatus(pool),
        pool.query<ScheduledJobRow>(
          `SELECT job_type, status, available_at, completed_at, last_error, payload, created_at
           FROM (
             SELECT job_type, status, available_at, completed_at, last_error, payload, created_at,
                    row_number() OVER (PARTITION BY job_type ORDER BY created_at DESC) AS rn
             FROM jobs
             WHERE job_type = ANY($1::text[])
           ) ranked
           WHERE rn <= 20
           ORDER BY created_at DESC`,
          [trackedTypes],
        ),
      ])
      const rows = jobsResult.rows
      const tasks: ScheduledTaskSummary[] = [
        {
          key: 'contact_sync',
          jobType: CONTACT_SYNC_JOB_TYPE,
          label: '飞书通讯录同步',
          description: '从飞书通讯录自动更新在职状态、新入职员工与离职采购员清理。',
          schedule: '每 24 小时自动运行',
          enabled: Boolean(config.FEISHU_APP_ID && config.FEISHU_APP_SECRET),
          status: contactSync.status,
          running: contactSync.running,
          lastRunAt: contactSync.lastRunAt,
          nextRunAt: contactSync.nextRunAt,
          lastError: contactSync.lastError,
          resultSummary: formatContactSummary(contactSync.lastResult),
          canTrigger: true,
        },
        summarizeGenericTask(
          {
            key: 'disk_retention',
            jobType: DISK_RETENTION_JOB_TYPE,
            label: '历史队列与载荷清理',
            description: '清理超过 14 天的已完成队列、已完成外发及已处理入站事件载荷，控制数据库与磁盘占用。',
            schedule: '每 24 小时自动运行',
            enabled: true,
          },
          rows,
          formatDiskRetentionSummary,
        ),
        summarizeGenericTask(
          {
            key: 'production_progress',
            jobType: PROGRESS_SUMMARY_JOB,
            label: '生产进度每日汇总',
            description: '按北京自然日统计待跟进生产单并向对应处理人及汇总群推送提醒。',
            schedule: '每日 10:00（北京时间）',
            enabled: progressConfigured(config),
          },
          rows,
        ),
        summarizeGenericTask(
          {
            key: 'supplier_duplicates',
            jobType: SUPPLIER_DUPLICATE_JOB,
            label: '供应商花名册查重',
            description: '每日巡检是否存在同名供应商被不同采购员重复维护，发现后推送提醒。',
            schedule: '每日 10:00（北京时间）',
            enabled: true,
          },
          rows,
        ),
      ]
      return { generatedAt: new Date().toISOString(), tasks }
    } catch (error) {
      request.log.error({ err: error }, 'Admin scheduled tasks query failed')
      return reply.code(503).send({ error: 'scheduled_tasks_unavailable', requestId: request.id })
    }
  })
}
