import { businessRecordIdSql } from './business-record-ids.js'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { publicRecordLabel } from '../../shared/job-labels.js'
import {
loadNotificationProductImage,
notificationText,
sendInteractiveMessage,
sendMessageUrgentApp,
uploadMessageImageBestEffort,
} from './feishu-notifications.js'
import type { LaborOutcomeNotificationType } from './labor-notification-cards.js'
import { buildLaborOrderCreatedCard, buildLaborOutcomeCard, buildLaborReviewCard, laborOutcomeNotificationTypes } from './labor-notification-cards.js'
import { quotePayloadFields } from './quote-payload.js'
import { shouldSuppressLaborOrderCreatedNotification } from './labor-notifications.js'
import { loadLaborReviewImage } from './labor-review-image.js'
import { suppressTestRecordDelivery, testRecordNotificationDeliverySql } from './test-record-notification-delivery.js'
export { buildLaborOrderCreatedCard, buildLaborOutcomeCard, buildLaborReviewCard, laborOutcomeNotificationTypes } from './labor-notification-cards.js'
export type { LaborOutcomeNotificationType } from './labor-notification-cards.js'

type LaborReviewNotification = {
  test_record_delivery_allowed?: boolean
  id: string
  title?: string | null
  recipient_union_id: string
  action_url: string | null
  feishu_message_id: string | null
  feishu_image_key: string | null
  created_at: Date | string
  business_id?: string | null
  labor_id: string
  feishu_record_id: string | null
  source_base_token?: string | null
  source_table_id?: string | null
  quote_payload: { fields?: Record<string, unknown> } | null
  quoter_name: string | null
  labor_status?: string | null
  labor_confirmation_status?: string | null
  skip_labor_confirmation?: boolean
}

function laborNotificationIsUrgent(title: string | null | undefined, urgent?: boolean) {
  return urgent === true || Boolean(title?.includes('加急'))
}

async function sendLaborReviewCard(
  pool: Pool,
  config: AppConfig,
  notification: LaborReviewNotification,
  notificationId: string,
  urgent: boolean,
) {
  const fields = quotePayloadFields(notification.quote_payload)
  const preview = notification.feishu_image_key
    ? { image: null, unavailable: false }
    : await loadLaborReviewImage(() => loadNotificationProductImage(pool, config, fields, notification), notificationId)
  const image = preview.image
  const uploaded = notification.feishu_image_key
    ? { imageKey: notification.feishu_image_key, degraded: false }
    : image
      ? await uploadMessageImageBestEffort(config, image)
      : { imageKey: null, degraded: false }
  const imageKey = uploaded.imageKey
  if (imageKey && !notification.feishu_image_key) {
    await pool.query('UPDATE notifications SET feishu_image_key = $2 WHERE id = $1', [notificationId, imageKey])
  }
  const publicId = publicRecordLabel(notification.feishu_record_id)
  const sku = notificationText(fields.SKU)
  const recordId = notification.business_id ?? notification.labor_id
  const actionUrl = notification.action_url || `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/labor-fee/${encodeURIComponent(publicId ?? notification.labor_id)}`
  return sendInteractiveMessage(config, notification.recipient_union_id, buildLaborReviewCard({
    imageKey,
    recordId,
    sku,
    material: notificationText(fields.材质),
    style: notificationText(fields.款式),
    quoter: notification.quoter_name || notificationText(fields.报价员),
    submittedAt: notification.created_at,
    actionUrl,
    urgent,
    imageUnavailable: preview.unavailable || uploaded.degraded,
  }), `aibj-${notificationId}`)
}

async function markLaborNotificationSent(pool: Pool, notificationId: string, messageId: string) {
  await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1", [notificationId, messageId])
}

export async function sendLaborSubmitReviewNotification(
  pool: Pool,
  config: AppConfig,
  notificationId: string,
  options?: { urgent?: boolean },
) {
  const result = await pool.query<LaborReviewNotification>(
    `SELECT ${testRecordNotificationDeliverySql('n')} AS test_record_delivery_allowed,
            n.id, n.title, n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key, n.created_at,
            l.id AS labor_id, ${businessRecordIdSql('labor', 'l.id')} AS business_id, pq.feishu_record_id,
            pq.source_base_token, pq.source_table_id, pq.payload AS quote_payload, quoter.name AS quoter_name
       FROM notifications n
       JOIN labor_fee_confirmations l ON l.id = n.entity_id
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
      WHERE n.id = $1 AND n.notification_type = 'labor.submit_review' AND n.delivery_channel = 'feishu'`,
    [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  if (await suppressTestRecordDelivery(pool, notificationId, notification.test_record_delivery_allowed)) return null
  const urgent = laborNotificationIsUrgent(notification.title, options?.urgent)
  let messageId = notification.feishu_message_id
  if (!messageId) {
    messageId = await sendLaborReviewCard(pool, config, notification, notificationId, urgent)
    await pool.query('UPDATE notifications SET feishu_message_id = $2 WHERE id = $1', [notificationId, messageId])
  }
  if (urgent) await sendMessageUrgentApp(config, messageId, [notification.recipient_union_id])
  await markLaborNotificationSent(pool, notificationId, messageId)
  return messageId
}

export async function sendLaborUrgentNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<LaborReviewNotification>(
    `SELECT ${testRecordNotificationDeliverySql('n')} AS test_record_delivery_allowed,
            n.id, n.title, n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key, n.created_at,
            l.id AS labor_id, ${businessRecordIdSql('labor', 'l.id')} AS business_id, pq.feishu_record_id,
            pq.source_base_token, pq.source_table_id, pq.payload AS quote_payload, quoter.name AS quoter_name
       FROM notifications n
       JOIN labor_fee_confirmations l ON l.id = n.entity_id
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
      WHERE n.id = $1 AND n.notification_type = 'labor.urgent' AND n.delivery_channel = 'feishu'`,
    [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  if (await suppressTestRecordDelivery(pool, notificationId, notification.test_record_delivery_allowed)) return null
  let messageId = notification.feishu_message_id
  if (!messageId) {
    const existing = await pool.query<{ feishu_message_id: string }>(
      `SELECT feishu_message_id
         FROM notifications
        WHERE entity_type = 'labor_fee_confirmation'
          AND entity_id = $1
          AND recipient_union_id = $2
          AND notification_type = 'labor.submit_review'
          AND feishu_message_id IS NOT NULL
        ORDER BY created_at DESC
        LIMIT 1`,
      [notification.labor_id, notification.recipient_union_id],
    )
    messageId = existing.rows[0]?.feishu_message_id ?? null
  }
  if (!messageId) {
    messageId = await sendLaborReviewCard(pool, config, notification, notificationId, true)
    await pool.query('UPDATE notifications SET feishu_message_id = $2 WHERE id = $1', [notificationId, messageId])
  }
  await sendMessageUrgentApp(config, messageId, [notification.recipient_union_id])
  await markLaborNotificationSent(pool, notificationId, messageId)
  return messageId
}

export async function sendLaborOrderCreatedNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<LaborReviewNotification>(
    `SELECT ${testRecordNotificationDeliverySql('n')} AS test_record_delivery_allowed,
            n.id, n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key, n.created_at,
            l.id AS labor_id, ${businessRecordIdSql('labor', 'l.id')} AS business_id, pq.feishu_record_id,
            pq.source_base_token, pq.source_table_id, pq.payload AS quote_payload,
            pq.labor_status, l.status AS labor_confirmation_status,
            (CASE WHEN po.payload->>'skipLaborConfirmation' = 'true' THEN true WHEN po.payload->>'skipLaborConfirmation' = 'false' THEN false ELSE COALESCE(po.payload->>'laborFlow' IN ('直接合同下单', '否'), false) END) AS skip_labor_confirmation,
            quoter.name AS quoter_name
       FROM notifications n
       JOIN labor_fee_confirmations l ON l.id = n.entity_id
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       LEFT JOIN production_orders po ON po.feishu_record_id = pq.production_record_id AND po.deleted_at IS NULL
       LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
      WHERE n.id = $1 AND n.notification_type = 'labor.order_created' AND n.delivery_channel = 'feishu'`,
    [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  if (await suppressTestRecordDelivery(pool, notificationId, notification.test_record_delivery_allowed)) return null
  if (notification.feishu_message_id) {
    return notification.feishu_message_id
  }
  if (shouldSuppressLaborOrderCreatedNotification({
    skipLaborConfirmation: notification.skip_labor_confirmation === true,
    productionQuoteStatus: notification.labor_status,
    laborConfirmationStatus: notification.labor_confirmation_status,
  })) {
    await pool.query(
      `UPDATE notifications
          SET feishu_status = 'not_applicable', read_at = COALESCE(read_at, now()),
              title = '工费确认已跳过', body = '该单已跳过工费确认，无需处理。'
        WHERE id = $1 AND feishu_message_id IS NULL`,
      [notificationId],
    )
    return undefined
  }
  const fields = quotePayloadFields(notification.quote_payload)
  const relatedId = notificationText(fields.关联报价ID)
  let relatedFields: Record<string, unknown> = {}
  let salespersonName = ''
  if (relatedId) {
    const related = await pool.query<{ payload: unknown; salesperson_name: string | null }>(
      `SELECT q.payload, salesperson.name AS salesperson_name
         FROM quotes q
         LEFT JOIN users salesperson ON salesperson.feishu_union_id = COALESCE(
           q.payload #>> '{fields,业务员,0,union_id}',
           q.payload #>> '{fields,业务员,union_id}'
         )
        WHERE q.deleted_at IS NULL AND q.feishu_record_id = $1
        LIMIT 1`,
      [relatedId],
    )
    relatedFields = quotePayloadFields(related.rows[0]?.payload)
    salespersonName = related.rows[0]?.salesperson_name?.trim() || ''
  }
  const image = notification.feishu_image_key
    ? null
    : await loadNotificationProductImage(pool, config, fields, notification)
      ?? await loadNotificationProductImage(pool, config, relatedFields)
  const imageKey = notification.feishu_image_key ?? (image ? (await uploadMessageImageBestEffort(config, image)).imageKey : null)
  if (imageKey && !notification.feishu_image_key) {
    await pool.query('UPDATE notifications SET feishu_image_key = $2 WHERE id = $1', [notificationId, imageKey])
  }
  const publicId = publicRecordLabel(notification.feishu_record_id)
  const sku = notificationText(fields.SKU) || notificationText(relatedFields.SKU)
  const recordId = notification.business_id ?? notification.labor_id
  const actionUrl = notification.action_url || `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/labor-fee/${encodeURIComponent(publicId ?? notification.labor_id)}`
  const messageId = await sendInteractiveMessage(config, notification.recipient_union_id, buildLaborOrderCreatedCard({
    imageKey,
    recordId,
    sku,
    material: notificationText(fields.材质) || notificationText(relatedFields.材质),
    style: notificationText(fields.款式) || notificationText(relatedFields.款式),
    salesperson: salespersonName || notificationText(relatedFields.业务员) || notificationText(fields.业务员),
    orderedAt: notification.created_at,
    requirements: notificationText(fields.生产要求) || notificationText(relatedFields.产品描述),
    actionUrl,
  }), `aibj-${notificationId}`)
  await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1", [notificationId, messageId])
  return messageId
}

function isLaborOutcomeType(value: string): value is LaborOutcomeNotificationType {
  return (laborOutcomeNotificationTypes as readonly string[]).includes(value)
}

function reasonFromNotificationBody(body: string) {
  const marker = '\n原因：'
  const index = body.indexOf(marker)
  if (index < 0) return ''
  return body.slice(index + marker.length).trim()
}

export async function sendLaborOutcomeNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<LaborReviewNotification & { notification_type: string; body: string; actor_name: string | null }>(
    `SELECT ${testRecordNotificationDeliverySql('n')} AS test_record_delivery_allowed,
            n.id, n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key, n.created_at,
            n.notification_type, n.body,
            l.id AS labor_id, ${businessRecordIdSql('labor', 'l.id')} AS business_id, pq.feishu_record_id,
            pq.source_base_token, pq.source_table_id, pq.payload AS quote_payload, quoter.name AS quoter_name,
            actor.name AS actor_name
       FROM notifications n
       JOIN labor_fee_confirmations l ON l.id = n.entity_id
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
       LEFT JOIN LATERAL (
         SELECT u.name
           FROM audit_logs a
           JOIN users u ON u.id = a.actor_id
          WHERE a.entity_type = 'labor_fee_confirmation' AND a.entity_id = l.id
            AND a.action = CASE n.notification_type
              WHEN 'labor.supplier_contract' THEN 'labor.approve'
              ELSE n.notification_type
            END
          ORDER BY a.created_at DESC
          LIMIT 1
       ) actor ON true
      WHERE n.id = $1 AND n.notification_type = ANY($2::text[]) AND n.delivery_channel = 'feishu'`,
    [notificationId, laborOutcomeNotificationTypes],
  )
  const notification = result.rows[0]
  if (!notification || !isLaborOutcomeType(notification.notification_type)) throw new Error('notification_not_found')
  if (await suppressTestRecordDelivery(pool, notificationId, notification.test_record_delivery_allowed)) return null
  if (notification.feishu_message_id) {
    return notification.feishu_message_id
  }
  const fields = quotePayloadFields(notification.quote_payload)
  const image = notification.feishu_image_key
    ? null
    : await loadNotificationProductImage(pool, config, fields, notification)
  const imageKey = notification.feishu_image_key ?? (image ? (await uploadMessageImageBestEffort(config, image)).imageKey : null)
  if (imageKey && !notification.feishu_image_key) {
    await pool.query('UPDATE notifications SET feishu_image_key = $2 WHERE id = $1', [notificationId, imageKey])
  }
  const publicId = publicRecordLabel(notification.feishu_record_id)
  const sku = notificationText(fields.SKU)
  const recordId = notification.business_id ?? notification.labor_id
  const fallbackPath = notification.notification_type === 'labor.supplier_contract' ? 'supplier-contracts' : 'labor-fee'
  const actionUrl = notification.action_url || `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/${fallbackPath}/${encodeURIComponent(publicId ?? notification.labor_id)}`
  const messageId = await sendInteractiveMessage(config, notification.recipient_union_id, buildLaborOutcomeCard({
    kind: notification.notification_type,
    imageKey,
    recordId,
    sku,
    material: notificationText(fields.材质),
    style: notificationText(fields.款式),
    actor: notification.actor_name || (notification.notification_type === 'labor.return_to_follower' ? '报价员' : '老板'),
    actedAt: notification.created_at,
    reason: reasonFromNotificationBody(notification.body),
    actionUrl,
  }), `aibj-${notificationId}`)
  await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1", [notificationId, messageId])
  return messageId
}
