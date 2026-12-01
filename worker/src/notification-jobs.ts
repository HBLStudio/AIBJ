import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { Job } from './job-handlers.js'
import { optionalPayloadString, requiredPayloadString } from './job-payload.js'
import { sendPendingFeishuTextNotification, sendQuoteRecognitionSuccessNotification, sendQuoteReviewNotification, sendQuoteStatusNotification, sendQuoteUrgentNotification } from '../../api/src/feishu-notifications.js'
import { sendBusinessNotification } from '../../api/src/feishu-business-notifications.js'
import { commentNotificationConfig } from '../../api/src/comment-notifications.js'
import { sendLaborOrderCreatedNotification, sendLaborOutcomeNotification, sendLaborSubmitReviewNotification, sendLaborUrgentNotification } from '../../api/src/labor-feishu-notifications.js'
import { CONTRACT_CHANGE_JOB_TYPE, sendContractChangeNotification } from '../../api/src/contract-change-notifications.js'

export const COMMENT_WITHDRAWAL_READY_SQL = `NOT EXISTS (
  SELECT 1 FROM notifications original_comment
  WHERE original_comment.id = CASE
    WHEN queued_job.payload->>'originalCommentNotificationId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN (queued_job.payload->>'originalCommentNotificationId')::uuid END
    AND original_comment.feishu_message_id IS NULL
    AND original_comment.feishu_status IN ('pending', 'retrying')
)`

export async function handleNotificationJob(pool: Pool, config: AppConfig, job: Pick<Job, 'job_type'>, payload: Record<string, unknown>) {
  for (const kind of ['quote', 'labor', 'production'] as const) {
    const { jobType, notificationType } = commentNotificationConfig[kind]
    if (job.job_type !== jobType) continue
    const notificationId = requiredPayloadString(payload, 'notificationId', `${kind}_comment_notification_id_missing`)
    const commentId = optionalPayloadString(payload, 'commentId')
    const originalCommentNotificationId = optionalPayloadString(payload, 'originalCommentNotificationId') ?? undefined
    const validCommentId = commentId && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(commentId)
    if (originalCommentNotificationId && !validCommentId) throw new Error('withdrawn_comment_id_invalid')
    await sendBusinessNotification(pool, config, notificationId,
      [originalCommentNotificationId ? `${notificationType}_withdrawn` : notificationType],
      validCommentId ? { kind, commentId, originalCommentNotificationId } : undefined)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return true
  }
  if (job.job_type === 'feishu.notification.quote.submit_review') {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'quote_notification_id_missing')
    await sendQuoteReviewNotification(pool, config, notificationId, { urgent: payload.urgent === true })
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) {
      await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    }
    return true
  }
  if (job.job_type === 'feishu.notification.quote.urgent') {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'quote_urgent_notification_id_missing')
    await sendQuoteUrgentNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) {
      await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    }
    return true
  }
  if (job.job_type === 'feishu.notification.quote.recognition_success') {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'quote_recognition_notification_id_missing')
    await sendQuoteRecognitionSuccessNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return true
  }
  if (job.job_type === 'feishu.notification.quote.status') {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'quote_status_notification_id_missing')
    await sendQuoteStatusNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return true
  }
  if (job.job_type === 'feishu.notification.production.text') {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'production_notification_id_missing')
    await sendPendingFeishuTextNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return true
  }
  if (job.job_type === 'feishu.notification.labor.submit_review') {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'labor_submit_review_notification_id_missing')
    await sendLaborSubmitReviewNotification(pool, config, notificationId, { urgent: payload.urgent === true })
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) {
      await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    }
    return true
  }
  if (job.job_type === 'feishu.notification.labor.urgent') {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'labor_urgent_notification_id_missing')
    await sendLaborUrgentNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) {
      await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    }
    return true
  }
  if (job.job_type === 'feishu.notification.labor.order_created') {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'labor_order_created_notification_id_missing')
    await sendLaborOrderCreatedNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) {
      await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    }
    return true
  }
  if (
    job.job_type === 'feishu.notification.labor.approve'
    || job.job_type === 'feishu.notification.labor.return'
    || job.job_type === 'feishu.notification.labor.return_to_follower'
    || job.job_type === 'feishu.notification.labor.supplier_contract'
  ) {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'labor_outcome_notification_id_missing')
    await sendLaborOutcomeNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) {
      await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    }
    return true
  }
  if (job.job_type === CONTRACT_CHANGE_JOB_TYPE) {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'contract_notification_id_missing')
    await sendContractChangeNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) {
      await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    }
    return true
  }
  if (
    job.job_type === 'feishu.notification.quote.recognition_timeout'
    || job.job_type === 'feishu.notification.alert.aggregate.summary'
    || job.job_type === 'feishu.notification.quote.pre_recognition'
    || job.job_type === 'feishu.notification.supplier.roster'
  ) {
    const notificationId = requiredPayloadString(payload, 'notificationId', 'quote_notification_id_missing')
    await sendPendingFeishuTextNotification(pool, config, notificationId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return true
  }
  return false
}
