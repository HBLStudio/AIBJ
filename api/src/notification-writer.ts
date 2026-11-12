import type { PoolClient } from 'pg'

type NotificationWriter = Pick<PoolClient, 'query'>

export async function writeNotification(
  client: NotificationWriter,
  input: {
    recipientUnionId: string | null | undefined
    notificationType: string
    title: string
    body?: string
    entityType?: string
    entityId?: string | null
    actionUrl?: string | null
    source?: string
    deliveryChannel?: 'system' | 'feishu'
    dedupeKey: string
    actorUnionId?: string | null
  },
) {
  const recipient = input.recipientUnionId?.trim()
  if (!recipient) return null
  const deliveryChannel = input.deliveryChannel ?? 'system'
  try {
    const result = await client.query<{ id: string }>(
      `INSERT INTO notifications
         (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key, actor_union_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $9 = 'feishu' THEN 'pending' ELSE 'not_applicable' END, $10, $11)
       ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
         SET notification_type = EXCLUDED.notification_type, title = EXCLUDED.title, body = EXCLUDED.body,
             entity_type = EXCLUDED.entity_type, entity_id = EXCLUDED.entity_id, action_url = EXCLUDED.action_url,
             source = EXCLUDED.source, delivery_channel = EXCLUDED.delivery_channel,
             feishu_status = EXCLUDED.feishu_status, actor_union_id = EXCLUDED.actor_union_id, read_at = NULL
       RETURNING id`,
      [recipient, input.notificationType, input.title, input.body ?? '', input.entityType ?? 'quote', input.entityId ?? null, input.actionUrl ?? null, input.source ?? 'system_result', deliveryChannel, input.dedupeKey, input.actorUnionId?.trim() || null],
    )
    return result.rows[0]?.id ?? null
  } catch { return null }
}

export function resultNotification(input: {
  recipientUnionId: string | null | undefined
  action: string
  label: string
  ok: boolean
  entityId?: string | null
  actionUrl?: string | null
  detail?: string
  entityType?: string
}) {
  return {
    recipientUnionId: input.recipientUnionId,
    notificationType: `action.${input.ok ? 'success' : 'failure'}`,
    title: `${input.label}${input.ok ? '成功' : '失败'}`,
    body: input.detail ?? `${input.label}${input.ok ? '已完成。' : '未完成，请稍后重试。'}`,
    entityType: input.entityType ?? 'quote',
    entityId: input.entityId,
    actionUrl: input.actionUrl,
    dedupeKey: `action.${input.ok ? 'success' : 'failure'}:${input.action}:${input.entityId ?? 'global'}`,
  }
}
