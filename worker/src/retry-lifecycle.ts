import type { Pool, PoolClient } from 'pg'
import { classifyAlertErrorCode, feishuTableFromJobType, recordSimilarAlert } from '../../api/src/alert-aggregate.js'
import { writeNotification } from '../../api/src/notification-writer.js'
import { publicRecordLabel, syncDeadLetterBody, syncRetrySucceededBody, syncRetryingBody } from '../../shared/job-labels.js'
import { automaticRetryLimit, retryNumberForAttempt, shouldNotifyRetrySucceeded } from './retry-policy.js'
import { isInboundReadJob, isTransientInboundReadFailure } from './inbound-transient-retry.js'
import { jobErrorLabel, jobTypeLabel } from '../../shared/job-labels.js'

type Queryable = Pick<PoolClient, 'query'>

type JobIdentity = {
  id: string
  job_type: string
  payload: unknown
  attempts: number
  max_attempts?: number
}

type Recipient = { unionId: string; entityId: string | null; entityType: string }

function payloadString(payload: unknown, key: string) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

async function resolveRecipients(client: Queryable, job: JobIdentity): Promise<Recipient[]> {
  const notificationId = payloadString(job.payload, 'notificationId')
  if (notificationId) {
    const result = await client.query<{ recipient_union_id: string; entity_id: string | null; entity_type: string | null }>(
      'SELECT recipient_union_id, entity_id, entity_type FROM notifications WHERE id = $1', [notificationId],
    )
    return result.rows.filter((row) => row.recipient_union_id).map((row) => ({
      unionId: row.recipient_union_id,
      entityId: row.entity_id,
      entityType: row.entity_type ?? 'quote',
    }))
  }

  const quoteId = payloadString(job.payload, 'quoteId')
  const quoteRecordId = payloadString(job.payload, 'recordId')
  if (quoteId || quoteRecordId) {
    const result = await client.query<{ union_id: string; entity_id: string }>(
      `SELECT COALESCE(owner.feishu_union_id, payload_user.feishu_union_id) AS union_id,
              q.id::text AS entity_id
       FROM quotes q
       LEFT JOIN users owner ON owner.id = q.owner_id
       LEFT JOIN users payload_user ON payload_user.feishu_union_id = CASE
         WHEN q.payload #>> '{fields,业务员,0,id_type}' IS NULL
              OR q.payload #>> '{fields,业务员,0,id_type}' = 'union_id'
         THEN q.payload #>> '{fields,业务员,0,id}'
         ELSE NULL
       END
       WHERE ${quoteId ? 'q.id::text = $1' : 'q.feishu_record_id = $1'}`, [quoteId ?? quoteRecordId],
    )
    return result.rows.filter((row) => row.union_id).map((row) => ({ unionId: row.union_id, entityId: row.entity_id, entityType: 'quote' }))
  }

  const orderId = payloadString(job.payload, 'orderId')
  if (orderId) {
    const result = await client.query<{ union_id: string; entity_id: string }>(
      `SELECT u.feishu_union_id AS union_id, p.id::text AS entity_id
       FROM production_orders p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = $1`, [orderId],
    )
    return result.rows.filter((row) => row.union_id).map((row) => ({ unionId: row.union_id, entityId: row.entity_id, entityType: 'production_order' }))
  }

  return []
}

function lifecycleActionUrl(recipient: Recipient, job: JobIdentity) {
  const id = publicRecordLabel(payloadString(job.payload, 'recordId')) ?? publicRecordLabel(recipient.entityId)
  if (!id) return null
  if (recipient.entityType === 'quote') return `/quotes/${encodeURIComponent(id)}`
  if (recipient.entityType === 'labor_fee_confirmation') return `/labor-fee/${encodeURIComponent(id)}`
  return null
}

function lifecycleInput(job: JobIdentity, recipient: Recipient, type: string, title: string, body: string, suffix: string) {
  return {
    recipientUnionId: recipient.unionId,
    notificationType: type,
    title,
    body,
    entityType: recipient.entityType,
    entityId: recipient.entityId,
    actionUrl: lifecycleActionUrl(recipient, job),
    source: 'sync_lifecycle',
    dedupeKey: `sync.lifecycle:${job.id}:${suffix}`,
  }
}

export async function persistRetryingNotification(client: Queryable, job: JobIdentity, errorMessage: string) {
  const retryNumber = retryNumberForAttempt(job.attempts) + 1
  const maxRetries = automaticRetryLimit(job.max_attempts)
  const transientRead = isTransientInboundReadFailure(job, errorMessage)
  if (transientRead ? job.attempts !== 1 && job.attempts !== (job.max_attempts ?? 6) : retryNumber > maxRetries) return
  try {
    const recipients = await resolveRecipients(client, job)
    for (const recipient of recipients) {
      await writeNotification(client, lifecycleInput(
        job, recipient, 'sync.retrying', '自动重试中',
        transientRead
          ? `${jobTypeLabel(job.job_type)}暂未完成，${job.attempts === 1 ? '系统将自动延后重试' : '已转为低频自动重试，恢复后自动同步'}，无需重复提交。原因：${jobErrorLabel(errorMessage)}`
          : syncRetryingBody(job.job_type, retryNumber, maxRetries, errorMessage.slice(0, 300)),
        transientRead ? `read-waiting:${job.attempts === 1 ? 'initial' : 'slow'}` : `retrying:${retryNumber}`,
      ))
    }
  } catch { /* lifecycle notification must not block the retry transaction */ }
}

export async function persistDeadLetterNotifications(client: Queryable, job: JobIdentity, errorMessage: string) {
  try {
    const recipients = await resolveRecipients(client, job)
    const detail = syncDeadLetterBody(job.job_type, job.attempts, errorMessage.slice(0, 300), job.id)
    for (const recipient of recipients) {
      await writeNotification(client, lifecycleInput(job, recipient, 'sync.dead_letter', '同步失败', detail, 'dead-letter:user'))
    }
    await recordSimilarAlert(client, {
      operationType: job.job_type,
      feishuTable: feishuTableFromJobType(job.job_type),
      errorCode: classifyAlertErrorCode(errorMessage),
      message: detail,
      entityType: recipients[0]?.entityType ?? 'sync_job',
      entityId: recipients[0]?.entityId ?? job.id,
      notificationType: 'sync.dead_letter',
      title: '需要管理员处理',
      deliveryChannel: 'system',
    })
  } catch { /* lifecycle notification must not block the failure transaction */ }
}

export async function notifyRetrySucceeded(pool: Pool, job: JobIdentity) {
  if (!shouldNotifyRetrySucceeded(job.attempts) && !(job.attempts >= 2 && isInboundReadJob(job))) return
  try {
    const recipients = await resolveRecipients(pool, job)
    for (const recipient of recipients) {
      await writeNotification(pool, lifecycleInput(
        job, recipient, 'sync.retry_succeeded', '重试成功',
        syncRetrySucceededBody(job.job_type, job.attempts), isInboundReadJob(job) ? 'read-succeeded' : `succeeded:${job.attempts}`,
      ))
    }
  } catch { /* delivery of a lifecycle notification is best effort */ }
}
