import type { AppConfig } from '../../shared/config.js'
import { quotePublicRef } from '../../shared/job-labels.js'
import { enqueueJob } from './job-enqueue.js'

type QueryClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ id?: string }> }>
}

export async function enqueueQuoteApprovedUpdatedNotification(
  client: QueryClient,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    quoteId: string
    status?: string | null
    version: number
    feishuRecordId?: string | null
    salespersonUnionId?: string | null
    operatorUnionId?: string | null
    operatorName?: string | null
  },
) {
  if (input.status !== 'approved') return
  const recipient = input.salespersonUnionId?.trim()
  const operator = input.operatorUnionId?.trim()
  if (!recipient || recipient === operator) return
  const base = (config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL).replace(/\/$/, '')
  const actionUrl = `${base}/quotes/${encodeURIComponent(input.feishuRecordId ?? input.quoteId)}`
  const operatorName = input.operatorName?.trim() || '报价员'
  const notification = await client.query(
    `INSERT INTO notifications
       (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
     VALUES ($1, 'quote.approved_updated', '已通过报价已更新', $2, 'quote', $3, $4, 'workflow', 'feishu', 'pending', $5)
     ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
       SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
           action_url = EXCLUDED.action_url, read_at = NULL, feishu_status = 'pending', feishu_message_id = NULL
     RETURNING id`,
    [
      recipient,
      `${operatorName} 已更新${quotePublicRef(input.feishuRecordId)}。`,
      input.quoteId,
      actionUrl,
      `quote.approved_updated:${input.quoteId}:${input.version}`,
    ],
  )
  const notificationId = notification.rows[0]?.id
  if (!notificationId) throw new Error('quote_notification_create_failed')
  const outbox = await client.query(
    `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
     VALUES ('feishu.notification.quote.status', 'quote', $1, $2, $3)
     ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
     RETURNING id`,
    [input.quoteId, { quoteId: input.quoteId, notificationId }, `feishu.notification.quote.status:${notificationId}`],
  )
  await enqueueJob(client, 'feishu.notification.quote.status', {
    quoteId: input.quoteId,
    notificationId,
    outboxId: outbox.rows[0]?.id,
  })
}
