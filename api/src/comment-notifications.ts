import { enqueueJob } from './job-enqueue.js'

type QueryClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ id?: string }>; rowCount?: number | null }>
}

export type CommentNotificationKind = 'quote' | 'labor' | 'production'

const commentNotificationConfig = {
  quote: {
    notificationType: 'quote.comment',
    title: '报价评论提醒',
    entityType: 'quote',
    jobType: 'feishu.notification.quote.comment',
    scopeLabel: '报价',
  },
  labor: {
    notificationType: 'labor.comment',
    title: '工费评论提醒',
    entityType: 'labor_fee_confirmation',
    jobType: 'feishu.notification.labor.comment',
    scopeLabel: '工费审核',
  },
  production: {
    notificationType: 'production.comment',
    title: '生产单评论提醒',
    entityType: 'production_order',
    jobType: 'feishu.notification.production.comment',
    scopeLabel: '生产单',
  },
} as const

export function uniqueUnionIds(ids: Array<string | null | undefined>, exclude?: string | null) {
  const unique = new Set<string>()
  for (const id of ids) {
    const value = id?.trim()
    if (value) unique.add(value)
  }
  const skipped = exclude?.trim()
  if (skipped) unique.delete(skipped)
  return [...unique]
}

export function commentNotificationBody(authorName: string, scopeLabel: string, body: string) {
  const content = body.trim()
  const preview = content.length > 160 ? content.slice(0, 160) + '…（完整内容见详情）' : content
  const author = authorName.trim() || '同事'
  return author + ' 在' + scopeLabel + '中新增了评论。\n评论内容：' + (preview || '未填写文字，请查看详情中的附件。') + '\n下一步：请查看完整评论及附件，按需回复或处理。'
}


export function quoteCommentRelatedRecipients(input: {
  authorUnionId: string
  hasSalesRole: boolean
  hasQuoterRole: boolean
  salespersonUnionId?: string | null
  quoterUnionId?: string | null
}) {
  if (input.hasSalesRole && !input.hasQuoterRole) return uniqueUnionIds([input.quoterUnionId], input.authorUnionId)
  if (input.hasQuoterRole && !input.hasSalesRole) return uniqueUnionIds([input.salespersonUnionId], input.authorUnionId)
  return uniqueUnionIds([input.salespersonUnionId, input.quoterUnionId], input.authorUnionId)
}

export function laborCommentRelatedRecipients(input: {
  authorUnionId: string
  hasQuoterRole: boolean
  hasBossRole: boolean
  assignedQuoterUnionId?: string | null
  bossUnionIds: Array<string | null | undefined>
}) {
  if (input.hasQuoterRole && !input.hasBossRole) return uniqueUnionIds(input.bossUnionIds, input.authorUnionId)
  if (input.hasBossRole && !input.hasQuoterRole) return uniqueUnionIds([input.assignedQuoterUnionId], input.authorUnionId)
  return uniqueUnionIds([input.assignedQuoterUnionId, ...input.bossUnionIds], input.authorUnionId)
}

export async function enqueueCommentFeishuNotifications(
  client: QueryClient,
  input: {
    kind: CommentNotificationKind
    authorUnionId: string
    authorName: string
    body: string
    entityId: string
    actionUrl: string
    commentId: string
    recipients: Array<string | null | undefined>
  },
) {
  const config = commentNotificationConfig[input.kind]
  const recipients = uniqueUnionIds(input.recipients, input.authorUnionId)
  const notificationBody = commentNotificationBody(input.authorName, config.scopeLabel, input.body)
  for (const unionId of recipients) {
    const notification = await client.query(
      `INSERT INTO notifications (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key, actor_union_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'comment', 'feishu', 'pending', $8, $9)
       ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE SET body = EXCLUDED.body, read_at = NULL, feishu_status = 'pending', actor_union_id = EXCLUDED.actor_union_id
       RETURNING id`,
      [unionId, config.notificationType, config.title, notificationBody, config.entityType, input.entityId, input.actionUrl, `${config.notificationType}:${input.commentId}:${unionId}`, input.authorUnionId],
    )
    const notificationId = notification.rows[0]?.id
    if (!notificationId) continue
    const outbox = await client.query(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
       RETURNING id`,
      [config.jobType, config.entityType, input.entityId, { commentId: input.commentId, notificationId }, `${config.jobType}:${notificationId}`],
    )
    await enqueueJob(client, config.jobType, { commentId: input.commentId, notificationId, outboxId: outbox.rows[0]?.id })
  }
}
