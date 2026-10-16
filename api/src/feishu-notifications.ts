import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_BYTES } from '../../shared/upload-limits.js'
import { downloadQuoteImage } from './feishu-base.js'
import { feishuTextNotificationUuid } from './feishu-im-message.js'
import { sendInteractiveMessage, sendMessageUrgentApp, sendTextMessage, uploadMessageImage } from './feishu-notification-delivery.js'
import { quotePayloadFields } from './quote-payload.js'
import { personUnionIdSql } from './quote-store-records.js'
import { readResponseBufferWithLimit } from './response-body.js'
export { archiveLaborComment, archiveQuoteComment } from './feishu-comment-archive.js'
export { sendInteractiveChatMessage, sendInteractiveMessage, sendMessageUrgentApp, sendTextMessage, uploadMessageImage } from './feishu-notification-delivery.js'
export { projectNotificationToFeishu, syncNotificationTypesToFeishu } from './feishu-notification-projection.js'
const MAX_NOTIFICATION_TEXT_DEPTH = 8
const MAX_NOTIFICATION_TEXT_ITEMS = 100
const MAX_NOTIFICATION_TEXT_LENGTH = 500
const MAX_NOTIFICATION_IMAGE_CANDIDATES = 400

type QuoteReviewNotification = {
  id: string
  title?: string | null
  recipient_union_id: string
  action_url: string | null
  feishu_message_id: string | null
  feishu_image_key: string | null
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

function formatDate(value: Date | string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value))
}

function formatTitleDate(value: Date | string) {
  return formatDate(value).replace('/', '-').replace(',', '')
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
  const elements: Array<Record<string, unknown>> = []
  if (input.imageKey) {
    elements.push({
      tag: 'img', element_id: 'product_image', img_key: input.imageKey,
      alt: { tag: 'plain_text', content: '产品图片' }, scale_type: 'fit_horizontal', preview: true,
    })
  }
  elements.push({
    tag: 'div', element_id: 'quote_info', text_size: 'heading', fields: [
      { is_short: true, text: { tag: 'lark_md', content: `材质\n<text_tag color='blue'>${input.material || '未填写'}</text_tag>` } },
      { is_short: true, text: { tag: 'lark_md', content: `款式\n<text_tag color='green'>${input.style || '未填写'}</text_tag>` } },
      // Bot-sent cards only accept open_id in at/person; identity here is union_id, so show the name.
      { is_short: true, text: { tag: 'plain_text', content: `业务员\n${input.salesperson || '未填写'}` } },
      { is_short: true, text: { tag: 'plain_text', content: `提交日期\n${formatDate(input.submittedAt)}` } },
    ],
  })
  elements.push({
    tag: 'button', element_id: 'open_quote', text: { tag: 'plain_text', content: '查看报价' }, type: 'primary_filled', width: 'fill',
    behaviors: [{ type: 'open_url', default_url: input.actionUrl }],
  })
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: `${input.urgent ? '报价待审核（加急）' : '报价待审核'} · ${formatTitleDate(input.submittedAt)} · ${input.recordId}` },
      subtitle: { tag: 'plain_text', content: input.urgent ? '业务员已加急提交报价，请尽快处理' : '业务员已提交报价，请及时处理' },
      template: input.urgent ? 'red' : 'blue',
    },
    body: { direction: 'vertical', padding: '12px 12px 20px 12px', vertical_spacing: 'medium', elements },
  }
}

export async function sendQuoteCommentNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<{ recipient_union_id: string; body: string; action_url: string | null; feishu_message_id: string | null }>(
    `SELECT recipient_union_id, body, action_url, feishu_message_id FROM notifications
     WHERE id = $1 AND notification_type = 'quote.comment' AND delivery_channel = 'feishu'`, [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  let messageId = notification.feishu_message_id
  if (!messageId) {
    messageId = await sendTextMessage(config, notification.recipient_union_id, `${notification.body}${notification.action_url ? `\n${notification.action_url}` : ''}`, feishuTextNotificationUuid('quote.comment', notificationId))
    await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1", [notificationId, messageId])
  }
  return messageId
}

export async function sendQuoteRecognitionSuccessNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<{ recipient_union_id: string; body: string; action_url: string | null; feishu_message_id: string | null }>(
    `SELECT recipient_union_id, body, action_url, feishu_message_id FROM notifications
     WHERE id = $1 AND notification_type = 'quote.recognition_success' AND delivery_channel = 'feishu'`, [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  let messageId = notification.feishu_message_id
  if (!messageId) {
    messageId = await sendTextMessage(config, notification.recipient_union_id, `${notification.body}${notification.action_url ? `\n${notification.action_url}` : ''}`, feishuTextNotificationUuid('quote.recognition_success', notificationId))
    await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1", [notificationId, messageId])
  }
  return messageId
}

export async function sendPendingFeishuTextNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<{ recipient_union_id: string; body: string; action_url: string | null; feishu_message_id: string | null; notification_type: string }>(
    `SELECT recipient_union_id, body, action_url, feishu_message_id, notification_type FROM notifications
     WHERE id = $1 AND delivery_channel = 'feishu'`, [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  let messageId = notification.feishu_message_id
  if (!messageId) {
    messageId = await sendTextMessage(config, notification.recipient_union_id, `${notification.body}${notification.action_url ? `\n${notification.action_url}` : ''}`, feishuTextNotificationUuid(notification.notification_type, notificationId))
    await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1", [notificationId, messageId])
  }
  return messageId
}

export async function sendQuoteStatusNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<{ recipient_union_id: string; body: string; action_url: string | null; feishu_message_id: string | null; notification_type: string }>(
    `SELECT recipient_union_id, body, action_url, feishu_message_id, notification_type FROM notifications
     WHERE id = $1 AND notification_type IN ('quote.approve', 'quote.return', 'quote.transfer', 'quote.approved_updated') AND delivery_channel = 'feishu'`, [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
  let messageId = notification.feishu_message_id
  if (!messageId) {
    messageId = await sendTextMessage(config, notification.recipient_union_id, `${notification.body}${notification.action_url ? `\n${notification.action_url}` : ''}`, feishuTextNotificationUuid(notification.notification_type, notificationId))
    await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1", [notificationId, messageId])
  }
  return messageId
}

export async function loadNotificationProductImage(pool: Pool, config: AppConfig, fields: Record<string, unknown>) {
  const rawImages = Array.isArray(fields.产品图片) ? fields.产品图片 : Array.isArray(fields.产品图) ? fields.产品图 : []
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
  const fileToken = notificationText(first.file_token)
  if (!fileToken) return null
  const response = await downloadQuoteImage(config, fileToken)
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
  const imageKey = notification.feishu_image_key ?? (image ? await uploadMessageImage(config, image) : null)
  if (imageKey && !notification.feishu_image_key) {
    await pool.query('UPDATE notifications SET feishu_image_key = $2 WHERE id = $1', [notificationId, imageKey])
  }
  const actionUrl = notification.action_url || `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/quotes/${encodeURIComponent(notification.feishu_record_id ?? notification.quote_id)}`
  return sendInteractiveMessage(config, notification.recipient_union_id, buildQuoteReviewCard({
    imageKey,
    recordId: notification.feishu_record_id ?? notification.quote_id,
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
    `SELECT n.id, n.title, n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key,
            q.id AS quote_id, q.feishu_record_id, q.created_at, q.payload AS quote_payload,
            salesperson.name AS salesperson_name
     FROM notifications n
     JOIN quotes q ON q.id = n.entity_id
     LEFT JOIN users salesperson ON salesperson.feishu_union_id = ${personUnionIdSql('业务员')}
     WHERE n.id = $1 AND n.notification_type = 'quote.submit_review' AND n.delivery_channel = 'feishu'`, [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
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
    `SELECT n.id, n.title, n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key,
            q.id AS quote_id, q.feishu_record_id, q.created_at, q.payload AS quote_payload,
            salesperson.name AS salesperson_name
     FROM notifications n
     JOIN quotes q ON q.id = n.entity_id
     LEFT JOIN users salesperson ON salesperson.feishu_union_id = ${personUnionIdSql('业务员')}
     WHERE n.id = $1 AND n.notification_type = 'quote.urgent' AND n.delivery_channel = 'feishu'`, [notificationId],
  )
  const notification = result.rows[0]
  if (!notification) throw new Error('notification_not_found')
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
