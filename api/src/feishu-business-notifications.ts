import { businessRecordIdSql } from './business-record-ids.js'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { buildBusinessNotificationCard } from './business-notification-card.js'
import { businessNotificationCopy } from './business-notification-copy.js'
import { feishuTextNotificationUuid } from './feishu-im-message.js'
import { sendInteractiveMessage } from './feishu-notification-delivery.js'

type BusinessNotification = {
  notification_type: string
  recipient_union_id: string
  title: string
  body: string | null
  entity_id: string | null
  business_id?: string | null
  created_at: Date | string
  action_url: string | null
  feishu_message_id: string | null
}

export async function sendBusinessNotification(pool: Pool, config: AppConfig, notificationId: string, allowedTypes?: string[]) {
  const result = await pool.query<BusinessNotification>(
    `SELECT recipient_union_id, title, body, entity_id, created_at, CASE entity_type
         WHEN 'quote' THEN ${businessRecordIdSql('quotation', 'notifications.entity_id')}
         WHEN 'production_order' THEN ${businessRecordIdSql('production', 'notifications.entity_id')}
         WHEN 'labor_fee_confirmation' THEN ${businessRecordIdSql('labor', 'notifications.entity_id')}
         WHEN 'supplier_contract' THEN ${businessRecordIdSql('contract', 'notifications.entity_id')}
       END AS business_id, action_url, feishu_message_id, notification_type
       FROM notifications
      WHERE id = $1 AND delivery_channel = 'feishu'
        AND ($2::text[] IS NULL OR notification_type = ANY($2::text[]))`,
    [notificationId, allowedTypes ?? null],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  let messageId = notification.feishu_message_id
  if (!messageId) {
    const copy = businessNotificationCopy(notification.notification_type, notification.title, notification.body)
    const card = buildBusinessNotificationCard({
      ...copy,
      recordId: notification.business_id || notification.entity_id || notificationId,
      recordLabel: notification.entity_id ? copy.recordLabel : '通知 ID',
      createdAt: notification.created_at,
      actionUrl: notification.notification_type.startsWith('production.')
        ? `${(config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL).replace(/\/$/, '')}/production-orders`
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
