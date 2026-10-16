import { enqueueJob } from './job-enqueue.js'
import { writeNotification } from './notification-writer.js'

export const ALERT_AGGREGATE_WINDOW_MS = 60 * 60 * 1000

/** 飞书「同类失败汇总」只发给这两位在职用户，不发给全体超级管理员。 */
export const ALERT_SUMMARY_RECIPIENT_NAMES = ['黄彬琳', '王沈翔'] as const

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows?: Array<Record<string, unknown>>; rowCount?: number | null }> }

export type SimilarAlertInput = {
  operationType: string
  feishuTable: string
  errorCode: string
  message: string
  entityType?: string
  entityId?: string | null
  actionUrl?: string | null
  notificationType: string
  title: string
  deliveryChannel?: 'system' | 'feishu'
}

function lockKey(input: Pick<SimilarAlertInput, 'operationType' | 'feishuTable' | 'errorCode'>) {
  return `alert:${input.operationType}:${input.feishuTable}:${input.errorCode}`
}

async function resolveAdmins(client: Queryable) {
  const result = await client.query(
    `SELECT DISTINCT u.feishu_union_id AS union_id
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'super_admin'
      WHERE u.is_active = true`,
  )
  return (result.rows ?? []).map((row) => typeof row.union_id === 'string' ? row.union_id : '').filter(Boolean)
}

async function resolveNamedActiveUsers(client: Queryable, names: readonly string[]) {
  const result = await client.query(
    `SELECT DISTINCT ON (u.name) u.feishu_union_id AS union_id
       FROM users u
       LEFT JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       LEFT JOIN roles r ON r.id = ra.role_id
      WHERE u.is_active = true
        AND u.name = ANY($1::text[])
        AND COALESCE(BTRIM(u.feishu_union_id), '') <> ''
      ORDER BY u.name, CASE WHEN r.code = 'super_admin' THEN 0 ELSE 1 END, u.feishu_union_id`,
    [names],
  )
  return (result.rows ?? []).map((row) => typeof row.union_id === 'string' ? row.union_id.trim() : '').filter(Boolean)
}

async function notifyAdmins(client: Queryable, input: SimilarAlertInput, body: string, dedupeSuffix: string) {
  const admins = input.notificationType === 'alert.aggregate.summary'
    ? await resolveNamedActiveUsers(client, ALERT_SUMMARY_RECIPIENT_NAMES)
    : await resolveAdmins(client)
  const deliveryChannel = input.deliveryChannel ?? 'system'
  for (const unionId of admins) {
    const notificationId = await writeNotification(client as Parameters<typeof writeNotification>[0], {
      recipientUnionId: unionId,
      notificationType: input.notificationType,
      title: input.title,
      body,
      entityType: input.entityType ?? 'sync_job',
      entityId: input.entityId ?? null,
      actionUrl: input.actionUrl ?? null,
      source: 'alert_aggregate',
      deliveryChannel,
      dedupeKey: `alert:${input.notificationType}:${input.operationType}:${input.feishuTable}:${input.errorCode}:${unionId}:${dedupeSuffix}`,
    })
    if (deliveryChannel === 'feishu' && notificationId) {
      const jobType = `feishu.notification.${input.notificationType}`
      const outbox = await client.query(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ($1, 'notification', $2, $3, $4)
         ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
         RETURNING id`,
        [jobType, notificationId, { notificationId }, `${jobType}:${notificationId}`],
      )
      const outboxId = typeof outbox.rows?.[0]?.id === 'string' ? outbox.rows[0].id : null
      await enqueueJob(client, jobType, { notificationId, outboxId }, { idempotencyKey: outboxId ? `${jobType}:${outboxId}` : `${jobType}:${notificationId}` })
    }
  }
}

export function classifyAlertErrorCode(message: string) {
  const trimmed = message.trim()
  const token = trimmed.split(/[\s:：]/, 1)[0] ?? 'unknown'
  return token.slice(0, 120) || 'unknown'
}

export function feishuTableFromJobType(jobType: string) {
  if (jobType.includes('new_quote')) return 'new_quote'
  if (jobType.includes('pearl_price') || jobType.includes('reference')) return 'reference'
  if (jobType.includes('role')) return 'role'
  if (jobType.includes('production_order')) return 'production_order'
  if (jobType.includes('notification')) return 'notification'
  if (jobType.includes('quote')) return 'quote'
  return 'other'
}

export async function recordSimilarAlert(client: Queryable, input: SimilarAlertInput) {
  try {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey(input)])
    const open = await client.query(
      `SELECT id, occurrence_count
         FROM alert_aggregates
        WHERE operation_type = $1 AND feishu_table = $2 AND error_code = $3 AND window_ends_at > now()
        ORDER BY window_started_at DESC
        LIMIT 1
        FOR UPDATE`,
      [input.operationType, input.feishuTable, input.errorCode],
    )
    const current = open.rows?.[0]
    if (!current || typeof current.id !== 'string') {
      const inserted = await client.query(
        `INSERT INTO alert_aggregates
           (operation_type, feishu_table, error_code, window_started_at, window_ends_at, occurrence_count, first_message, last_message)
         VALUES ($1, $2, $3, now(), now() + ($4 * interval '1 millisecond'), 1, $5, $5)
         RETURNING id`,
        [input.operationType, input.feishuTable, input.errorCode, ALERT_AGGREGATE_WINDOW_MS, input.message.slice(0, 2_000)],
      )
      const aggregateId = typeof inserted.rows?.[0]?.id === 'string' ? inserted.rows[0].id : null
      await notifyAdmins(client, input, input.message, aggregateId ?? 'first')
      if (aggregateId) {
        await enqueueJob(
          client,
          'alert.aggregate.summary',
          { aggregateId },
          {
            availableAt: new Date(Date.now() + ALERT_AGGREGATE_WINDOW_MS),
            idempotencyKey: `alert.aggregate.summary:${aggregateId}`,
          },
        )
      }
      return { first: true, count: 1, aggregateId }
    }
    await client.query(
      `UPDATE alert_aggregates
          SET occurrence_count = occurrence_count + 1, last_message = $2
        WHERE id = $1`,
      [current.id, input.message.slice(0, 2_000)],
    )
    return { first: false, count: Number(current.occurrence_count ?? 1) + 1, aggregateId: current.id }
  } catch {
    return { first: false, count: 0, aggregateId: null }
  }
}

/** Feishu summary is skipped when the counted failures are dead-letter jobs and none of them are still open. */
export function shouldSendAlertAggregateSummary(occurrenceCount: number, matchedJobs: number, openDeadLetters: number) {
  if (occurrenceCount <= 1) return false
  if (matchedJobs > 0 && openDeadLetters <= 0) return false
  return true
}

export function requestIdsInAlertMessages(...messages: Array<string | null | undefined>) {
  const pattern = /请求 ID：([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi
  const ids = new Set<string>()
  for (const message of messages) {
    if (!message) continue
    for (const match of message.matchAll(pattern)) {
      if (match[1]) ids.add(match[1].toLowerCase())
    }
  }
  return [...ids]
}

const ALERT_ERROR_TOKEN_SQL = `COALESCE(NULLIF(left(split_part(split_part(split_part(btrim(COALESCE(last_error, '')), ' ', 1), ':', 1), '：', 1), 120), ''), 'unknown')`

export async function handleAlertAggregateSummary(client: Queryable, aggregateId: string) {
  const result = await client.query(
    `SELECT id, operation_type, feishu_table, error_code, occurrence_count, first_message, last_message, window_started_at, window_ends_at
       FROM alert_aggregates
      WHERE id = $1`,
    [aggregateId],
  )
  const row = result.rows?.[0]
  if (!row || typeof row.id !== 'string') return
  const count = Number(row.occurrence_count ?? 0)
  const operationType = String(row.operation_type ?? '')
  const feishuTable = String(row.feishu_table ?? '')
  const errorCode = String(row.error_code ?? '')
  const jobs = await client.query(
    `SELECT count(*)::text AS total_count,
            count(*) FILTER (WHERE status = 'dead_letter')::text AS open_count
       FROM jobs
      WHERE job_type = $1
        AND dead_lettered_at >= $2
        AND dead_lettered_at <= $3
        AND ${ALERT_ERROR_TOKEN_SQL} = $4`,
    [operationType, row.window_started_at ?? null, row.window_ends_at ?? null, errorCode],
  )
  let matchedJobs = Number(jobs.rows?.[0]?.total_count ?? 0)
  let openDeadLetters = Number(jobs.rows?.[0]?.open_count ?? 0)
  if (matchedJobs === 0 && openDeadLetters === 0) {
    const requestIds = requestIdsInAlertMessages(String(row.first_message ?? ''), String(row.last_message ?? ''))
    if (requestIds.length > 0) {
      const referenced = await client.query(
        `SELECT count(*)::text AS total_count,
                count(*) FILTER (WHERE status = 'dead_letter')::text AS open_count
           FROM jobs
          WHERE job_type = $1 AND id = ANY($2::uuid[])`,
        [operationType, requestIds],
      )
      matchedJobs = Number(referenced.rows?.[0]?.total_count ?? 0)
      openDeadLetters = Number(referenced.rows?.[0]?.open_count ?? 0)
    }
  }
  if (!shouldSendAlertAggregateSummary(count, matchedJobs, openDeadLetters)) return
  const body = `过去 1 小时内 ${operationType} / ${feishuTable} / ${errorCode} 共出现 ${count} 次。首次：${String(row.first_message ?? '')} 最近：${String(row.last_message ?? '')}`
  await notifyAdmins(client, {
    operationType,
    feishuTable,
    errorCode,
    message: body,
    notificationType: 'alert.aggregate.summary',
    title: '同类失败汇总',
    deliveryChannel: 'feishu',
    entityType: 'alert_aggregate',
    entityId: aggregateId,
  }, body, aggregateId)
}
