import { businessRecordIdSql } from './business-record-ids.js'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { buildBusinessNotificationCard } from './business-notification-card.js'
import { businessNotificationCopy } from './business-notification-copy.js'
import { feishuTextNotificationUuid } from './feishu-im-message.js'
import { sendInteractiveMessage } from './feishu-notification-delivery.js'
import { productionNotificationPath } from '../../shared/production-notification-navigation.js'
import { loadProductionNotificationContexts } from './production-notification-context.js'
import { productionNotificationPresentation } from './production-notification-presentation.js'
import { buildProductionCloseRequestCard } from './production-close-card.js'
import { getDataTablePermissions } from './data-table-permissions.js'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { suppressTestRecordDelivery, testRecordNotificationDeliverySql } from './test-record-notification-delivery.js'
import { commentNotificationConfig, type CommentNotificationKind } from './comment-notifications.js'

type BusinessNotification = {
  test_record_delivery_allowed?: boolean
  notification_type: string
  recipient_union_id: string
  title: string
  body: string | null
  entity_id: string | null
  business_id?: string | null
  created_at: Date | string
  action_url: string | null
  feishu_message_id: string | null
  actor_name?: string | null
}

function productionNotificationUrl(config: AppConfig, notification: BusinessNotification) {
  return (config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL).replace(/\/$/, '')
    + productionNotificationPath(notification.notification_type, notification.business_id, notification.entity_id, notification.title)
}

export async function sendBusinessNotification(pool: Pool, config: AppConfig, notificationId: string, allowedTypes?: string[], commentJob?: {
  kind: CommentNotificationKind
  commentId: string
  originalCommentNotificationId?: string
}) {
  const result = await pool.query<BusinessNotification>(
    `SELECT ${testRecordNotificationDeliverySql('notifications')} AS test_record_delivery_allowed,
       recipient_union_id, title, body, entity_id, created_at, CASE entity_type
         WHEN 'quote' THEN ${businessRecordIdSql('quotation', 'notifications.entity_id')}
         WHEN 'production_order' THEN ${businessRecordIdSql('production', 'notifications.entity_id')}
         WHEN 'labor_fee_confirmation' THEN ${businessRecordIdSql('labor', 'notifications.entity_id')}
         WHEN 'supplier_contract' THEN ${businessRecordIdSql('contract', 'notifications.entity_id')}
       END AS business_id, action_url, feishu_message_id, notification_type,
       (SELECT name FROM users WHERE feishu_union_id = notifications.actor_union_id) AS actor_name
       FROM notifications
      WHERE id = $1 AND delivery_channel = 'feishu'
        AND ($2::text[] IS NULL OR notification_type = ANY($2::text[]))`,
    [notificationId, allowedTypes ?? null],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  if (await suppressTestRecordDelivery(pool, notificationId, notification.test_record_delivery_allowed)) return null
  let messageId = notification.feishu_message_id
  if (!messageId) {
    if (commentJob) {
      const { notificationType, table, recordColumn } = commentNotificationConfig[commentJob.kind]
      const originalId = commentJob.originalCommentNotificationId
      const delivery = originalId
        ? await pool.query(`SELECT 1 FROM notifications original JOIN notifications withdrawal ON withdrawal.id = $1
             WHERE original.id = $2 AND original.notification_type = $3 AND original.feishu_message_id IS NOT NULL
               AND original.entity_type = withdrawal.entity_type AND original.entity_id = withdrawal.entity_id
               AND original.recipient_union_id = withdrawal.recipient_union_id
               AND original.dedupe_key = $3 || ':' || $4 || ':' || original.recipient_union_id
               AND starts_with(withdrawal.dedupe_key, $3 || '_withdrawn:' || original.id::text || ':')`,
          [notificationId, originalId, notificationType, commentJob.commentId])
        : await pool.query(`SELECT 1 FROM ${table} comment JOIN notifications original ON original.id = $1
             WHERE comment.id = $2 AND comment.${recordColumn} = original.entity_id AND comment.withdrawn_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM notifications withdrawal
                 WHERE withdrawal.recipient_union_id = original.recipient_union_id
                   AND withdrawal.notification_type = $3 || '_withdrawn'
                   AND starts_with(withdrawal.dedupe_key, $3 || '_withdrawn:' || original.id::text || ':'))`,
          [notificationId, commentJob.commentId, notificationType])
      if (!delivery.rows[0]) {
        await pool.query("UPDATE notifications SET feishu_status = 'not_applicable' WHERE id = $1", [notificationId])
        return null
      }
      if (originalId) {
        await pool.query("UPDATE notifications SET feishu_status = 'pending', source = 'comment' WHERE id = $1 AND source = 'comment_withdrawal_waiting'", [notificationId])
      }
    }
    if (notification.notification_type.startsWith('supplier.roster.')
      && !(await getDataTablePermissions(pool, { unionId: notification.recipient_union_id })).get(SUPPLIER_ROSTER_TABLE)?.canRead) {
      await pool.query("UPDATE notifications SET feishu_status = 'not_applicable' WHERE id = $1", [notificationId])
      return null
    }
    const copy = businessNotificationCopy(notification.notification_type, notification.title, notification.body)
    const context = notification.notification_type.startsWith('production.') && !notification.notification_type.endsWith('_withdrawn') && notification.entity_id
      ? (await loadProductionNotificationContexts(pool, config, notification.recipient_union_id, [{ ...notification, id: notificationId }])).get(notificationId) : null
    const fields = context ? [...context.fields, ...(notification.actor_name?.trim() ? [{ label: '操作人', value: notification.actor_name.trim() }] : [])] : undefined
    if (notification.notification_type === 'production.request_close' && notification.entity_id) {
      const card = buildProductionCloseRequestCard({
        notificationId,
        orderId: notification.entity_id,
        recordId: notification.business_id || notification.entity_id || notificationId,
        body: copy.body,
        createdAt: notification.created_at,
        requesterName: notification.actor_name,
        fields: context?.fields,
        actionUrl: productionNotificationUrl(config, notification),
      })
      messageId = await sendInteractiveMessage(
        config,
        notification.recipient_union_id,
        card,
        feishuTextNotificationUuid(notification.notification_type, notificationId),
      )
      await pool.query(
        "UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1",
        [notificationId, messageId],
      )
      return messageId
    }
    const card = buildBusinessNotificationCard({
      ...copy,
      ...productionNotificationPresentation(notification.notification_type, copy.body),
      recordId: notification.business_id || notification.entity_id || notificationId,
      recordLabel: notification.entity_id ? copy.recordLabel : '通知 ID',
      createdAt: notification.created_at,
      fields,
      actionUrl: notification.notification_type.startsWith('production.')
        ? productionNotificationUrl(config, notification)
        : notification.action_url,
    })
    // Keep the existing UUID when converting queued text jobs to cards.
    messageId = await sendInteractiveMessage(config, notification.recipient_union_id, card, feishuTextNotificationUuid(notification.notification_type, notificationId))
    await pool.query(
      "UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1",
      [notificationId, messageId],
    )
  }
  return messageId
}
