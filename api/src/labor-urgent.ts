import type { Pool } from 'pg'
import { uniqueUnionIds } from './comment-notifications.js'
import { enqueueJob } from './job-enqueue.js'
import { loadActiveBossUnionIds } from './labor-notifications.js'

export async function enqueueLaborUrgentNotifications(
  pool: Pick<Pool, 'query'>,
  input: {
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    laborId: string
    actionUrl: string
    extraUnionIds?: string[]
  },
) {
  try {
    const recipients = uniqueUnionIds(input.extraUnionIds ?? await loadActiveBossUnionIds(pool), input.operatorUnionId)
    if (!recipients.length) return
    const audit = await pool.query<{ id: string }>(
      `SELECT id::text AS id
         FROM audit_logs
        WHERE entity_type = 'labor_fee_confirmation' AND entity_id = $1 AND action = 'labor.urgent'
        ORDER BY created_at DESC
        LIMIT 1`,
      [input.laborId],
    )
    const auditId = audit.rows[0]?.id ?? input.laborId
    const operatorName = input.operatorName?.trim() || '报价员'
    const body = `${operatorName} 催促尽快审核该工费。`
    for (const unionId of recipients) {
      const notification = await pool.query<{ id: string }>(
        `INSERT INTO notifications
           (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
         VALUES ($1, 'labor.urgent', '工费加急', $2, 'labor_fee_confirmation', $3, $4, 'workflow', 'feishu', 'pending', $5)
         ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
           SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
               action_url = EXCLUDED.action_url, read_at = NULL, feishu_status = 'pending'
         RETURNING id`,
        [unionId, body, input.laborId, input.actionUrl, `labor.urgent:${input.laborId}:${auditId}:${unionId}`],
      )
      const notificationId = notification.rows[0]?.id
      if (!notificationId) continue
      const outbox = await pool.query<{ id: string }>(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ('feishu.notification.labor.urgent', 'labor_fee_confirmation', $1, $2, $3)
         ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
         RETURNING id`,
        [input.laborId, { laborId: input.laborId, notificationId }, `feishu.notification.labor.urgent:${notificationId}`],
      )
      await enqueueJob(pool, 'feishu.notification.labor.urgent', {
        laborId: input.laborId,
        notificationId,
        outboxId: outbox.rows[0]?.id,
      })
    }
  } catch {
    return
  }
}
