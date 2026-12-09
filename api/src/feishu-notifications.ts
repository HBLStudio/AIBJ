import { businessRecordIdSql } from './business-record-ids.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_BYTES } from '../../shared/upload-limits.js'
import { downloadQuoteImage } from './feishu-base.js'
import { buildBusinessNotificationCard } from './business-notification-card.js'
import { sendBusinessNotification } from './feishu-business-notifications.js'
import { sendInteractiveMessage, sendMessageUrgentApp, uploadMessageImageBestEffort } from './feishu-notification-delivery.js'
import { quotePayloadFields } from './quote-payload.js'
import { personUnionIdSql } from './quote-store-records.js'
import { notificationImageExtra } from './notification-image-context.js'
import { laborImageAttachmentRefs, resolveLaborImageDownloadExtra } from './labor-image-download-context.js'
import { parseMaybeJson } from './new-quote-fields.js'
import { readResponseBufferWithLimit } from './response-body.js'
import { suppressTestRecordDelivery, testRecordNotificationDeliverySql } from './test-record-notification-delivery.js'
export { sendInteractiveChatMessage, sendInteractiveMessage, sendMessageUrgentApp, sendTextMessage, uploadMessageImage, uploadMessageImageBestEffort } from './feishu-notification-delivery.js'
export { projectNotificationToFeishu, syncNotificationTypesToFeishu } from './feishu-notification-projection.js'
const MAX_NOTIFICATION_TEXT_DEPTH = 8
const MAX_NOTIFICATION_TEXT_ITEMS = 100
const MAX_NOTIFICATION_TEXT_LENGTH = 500
const MAX_NOTIFICATION_IMAGE_CANDIDATES = 400

type QuoteReviewNotification = {
  test_record_delivery_allowed?: boolean
  id: string
  title?: string | null
  recipient_union_id: string
  action_url: string | null
  feishu_message_id: string | null
  feishu_image_key: string | null
  business_id?: string | null
  quote_id: string
  feishu_record_id: string | null
  created_at: Date | string
  quote_payload: { fields?: Record<string, unknown> } | null
  salesperson_name: string | null
}

export function notificationText(value: unknown, depth = 0): string {
  if (depth > MAX_NOTIFICATION_TEXT_DEPTH) return ''
  if (Array.isArray(value)) return value.slice(0, MAX_NOTIFICATION_TEXT_ITEMS).map((item) => notificationText(item, depth + 1)).filter(Boolean).join(', ').slice(0, MAX_NOTIFICATION_TEXT_LENGTH)
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return notificationText(item.name ?? item.text ?? item.value, depth + 1)
  }
  return value == null ? '' : String(value).trim().slice(0, MAX_NOTIFICATION_TEXT_LENGTH)
}

export function notificationPersonUnionId(value: unknown): string | null {
  const item = Array.isArray(value) ? value[0] : value
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const person = item as Record<string, unknown>
  const idType = person.id_type ?? person.idType
  if (idType !== undefined && idType !== 'union_id') return null
  const unionId = person.union_id
  if (typeof unionId === 'string' && unionId.trim()) return unionId.trim()
  if (idType !== 'union_id') return null
  const id = person.id
  return typeof id === 'string' && id.trim() ? id.trim() : null
}

export function buildQuoteReviewCard(input: {
  imageKey?: string | null
  recordId: string
  style: string
  material: string
  salesperson: string
  submittedAt: Date | string
  actionUrl: string
  urgent?: boolean
}) {
  return buildBusinessNotificationCard({
    title: input.urgent ? '报价待审核（加急）' : '报价待审核',
    scope: '珠宝报价',
    body: `${input.urgent ? '业务员已加急提交报价。' : '业务员已提交报价，等待审核。'}
下一步：请核对产品资料和报价明细，审核通过或填写原因退回。`,
    tone: input.urgent ? 'danger' : 'info',
    imageKey: input.imageKey,
    fields: [
      { label: '材质', value: input.material },
      { label: '款式', value: input.style },
      { label: '业务员', value: input.salesperson },
    ],
    recordLabel: '报价 ID', recordId: input.recordId, createdAt: input.submittedAt,
    actionUrl: input.actionUrl, buttonLabel: '查看报价',
  })
}

export async function sendQuoteCommentNotification(pool: Pool, config: AppConfig, notificationId: string) {
  return sendBusinessNotification(pool, config, notificationId, ['quote.comment'])
}

export async function sendQuoteRecognitionSuccessNotification(pool: Pool, config: AppConfig, notificationId: string) {
  return sendBusinessNotification(pool, config, notificationId, ['quote.recognition_success'])
}

// Preserve the worker entry point for existing queued jobs; delivery now uses cards.
export async function sendPendingFeishuTextNotification(pool: Pool, config: AppConfig, notificationId: string) {
  return sendBusinessNotification(pool, config, notificationId)
}

export async function sendQuoteStatusNotification(pool: Pool, config: AppConfig, notificationId: string) {
  return sendBusinessNotification(pool, config, notificationId, ['quote.approve', 'quote.return', 'quote.transfer', 'quote.approved_updated'])
}

export async function loadNotificationProductImage(
  pool: Pool, config: AppConfig, fields: Record<string, unknown>,
  laborSource?: Parameters<typeof laborImageAttachmentRefs>[1],
) {
  const productImages = laborSource ? parseMaybeJson(fields.产品图) : fields.产品图
  const rawImages = Array.isArray(fields.产品图片) ? fields.产品图片 : Array.isArray(productImages) ? productImages : []
  const images = rawImages.slice(0, MAX_NOTIFICATION_IMAGE_CANDIDATES).filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
  const first = images[0]
  if (!first) return null
  const assetId = notificationText(first.asset_id)
  if (assetId) {
    const result = await pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
      'SELECT storage_path, content_type, original_name FROM file_assets WHERE id = $1 AND deleted_at IS NULL', [assetId],
    )
    const asset = result.rows[0]
    if (!asset) return null
    return { filename: asset.original_name, contentType: asset.content_type || 'application/octet-stream', buffer: await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, asset.storage_path)) }
  }
  const attachment = laborSource
    ? laborImageAttachmentRefs([first], laborSource, Array.isArray(fields.产品图片) ? '产品图片' : '产品图')[0]
    : undefined
  if (laborSource && !attachment) return null
  const fileToken = attachment?.fileToken ?? notificationText(first.file_token)
  if (!fileToken) return null
  const extra = attachment ? await resolveLaborImageDownloadExtra(config, attachment) : notificationImageExtra(first)
  const response = await downloadQuoteImage(config, fileToken, extra)
  return { filename: notificationText(first.name) || 'product-image', contentType: response.headers.get('content-type') || 'application/octet-stream', buffer: await readResponseBufferWithLimit(response, MAX_IMAGE_UPLOAD_BYTES) }
}

function quoteNotificationIsUrgent(title: string | null | undefined, urgent?: boolean) {
  return urgent === true || Boolean(title?.includes('加急'))
}

async function sendQuoteReviewCard(
  pool: Pool,
  config: AppConfig,
  notification: QuoteReviewNotification,
  notificationId: string,
  urgent: boolean,
) {
  const fields = quotePayloadFields(notification.quote_payload)
  const image = notification.feishu_image_key
    ? null
    : await loadNotificationProductImage(pool, config, fields)
  const imageKey = notification.feishu_image_key ?? (image ? (await uploadMessageImageBestEffort(config, image)).imageKey : null)
  if (imageKey && !notification.feishu_image_key) {
    await pool.query('UPDATE notifications SET feishu_image_key = $2 WHERE id = $1', [notificationId, imageKey])
  }
  const actionUrl = notification.action_url || `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/quotes/${encodeURIComponent(notification.feishu_record_id ?? notification.quote_id)}`
  return sendInteractiveMessage(config, notification.recipient_union_id, buildQuoteReviewCard({
    imageKey,
    recordId: notification.business_id ?? notification.quote_id,
    style: notificationText(fields.款式),
    material: notificationText(fields.材质),
    salesperson: notification.salesperson_name || notificationText(fields.业务员),
    submittedAt: notification.created_at,
    actionUrl,
    urgent,
  }), `aibj-${notificationId}`)
}

async function markQuoteNotificationSent(pool: Pool, notificationId: string, messageId: string) {
  await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1", [notificationId, messageId])
}

export async function sendQuoteReviewNotification(
  pool: Pool,
  config: AppConfig,
  notificationId: string,
  options?: { urgent?: boolean },
) {
  const result = await pool.query<QuoteReviewNotification>(
    `SELECT ${testRecordNotificationDeliverySql('n')} AS test_record_delivery_allowed,
            n.id, n.title, n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key,
            q.id AS quote_id, q.feishu_record_id, n.created_at, ${businessRecordIdSql('quotation', 'q.id')} AS business_id, q.payload AS quote_payload,
            salesperson.name AS salesperson_name
     FROM notifications n
     JOIN quotes q ON q.id = n.entity_id
     LEFT JOIN users salesperson ON salesperson.feishu_union_id = ${personUnionIdSql('业务员')}
     WHERE n.id = $1 AND n.notification_type = 'quote.submit_review' AND n.delivery_channel = 'feishu'`, [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  if (await suppressTestRecordDelivery(pool, notificationId, notification.test_record_delivery_allowed)) return null
  const urgent = quoteNotificationIsUrgent(notification.title, options?.urgent)
  let messageId = notification.feishu_message_id
  if (!messageId) {
    messageId = await sendQuoteReviewCard(pool, config, notification, notificationId, urgent)
    await pool.query('UPDATE notifications SET feishu_message_id = $2 WHERE id = $1', [notificationId, messageId])
  }
  if (urgent) await sendMessageUrgentApp(config, messageId, [notification.recipient_union_id])
  await markQuoteNotificationSent(pool, notificationId, messageId)
  return messageId
}

export async function sendQuoteUrgentNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<QuoteReviewNotification>(
    `SELECT ${testRecordNotificationDeliverySql('n')} AS test_record_delivery_allowed,
            n.id, n.title, n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key,
            q.id AS quote_id, q.feishu_record_id, n.created_at, ${businessRecordIdSql('quotation', 'q.id')} AS business_id, q.payload AS quote_payload,
            salesperson.name AS salesperson_name
     FROM notifications n
     JOIN quotes q ON q.id = n.entity_id
     LEFT JOIN users salesperson ON salesperson.feishu_union_id = ${personUnionIdSql('业务员')}
     WHERE n.id = $1 AND n.notification_type = 'quote.urgent' AND n.delivery_channel = 'feishu'`, [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  if (await suppressTestRecordDelivery(pool, notificationId, notification.test_record_delivery_allowed)) return null
  let messageId = notification.feishu_message_id
  if (!messageId) {
    const existing = await pool.query<{ feishu_message_id: string }>(
      `SELECT feishu_message_id
         FROM notifications
        WHERE entity_type = 'quote'
          AND entity_id = $1
          AND recipient_union_id = $2
          AND notification_type = 'quote.submit_review'
          AND feishu_message_id IS NOT NULL
        ORDER BY created_at DESC
        LIMIT 1`,
      [notification.quote_id, notification.recipient_union_id],
    )
    messageId = existing.rows[0]?.feishu_message_id ?? null
  }
  if (!messageId) {
    messageId = await sendQuoteReviewCard(pool, config, notification, notificationId, true)
    await pool.query('UPDATE notifications SET feishu_message_id = $2 WHERE id = $1', [notificationId, messageId])
  }
  await sendMessageUrgentApp(config, messageId, [notification.recipient_union_id])
  await markQuoteNotificationSent(pool, notificationId, messageId)
  return messageId
}
