import type { Pool } from 'pg'
import { uniqueUnionIds } from './comment-notifications.js'
import { enqueueJob } from './job-enqueue.js'
import { getSalesQuoteUrgentDailyLimit } from './system-settings.js'

export { quoteIsUrgent, quoteUrgentMode } from '../../shared/quote-urgent.js'

const BEIJING_TODAY_SQL = `(timezone('Asia/Shanghai', now()))::date`

export type QuoteUrgentQuota = {
  limit: number
  used: number
  remaining: number
  usedOn: string
}

type Queryable = { query: Pool['query'] }

export async function readQuoteUrgentQuota(pool: Queryable, actorUnionId: string): Promise<QuoteUrgentQuota> {
  const limit = await getSalesQuoteUrgentDailyLimit(pool)
  const result = await pool.query<{ used_count: string; used_on: string }>(
    `SELECT used_count::text AS used_count, ${BEIJING_TODAY_SQL}::text AS used_on
       FROM quote_urgent_daily_usage
      WHERE actor_union_id = $1 AND used_on = ${BEIJING_TODAY_SQL}
      LIMIT 1`,
    [actorUnionId],
  )
  const used = Math.max(0, Number.parseInt(result.rows[0]?.used_count ?? '0', 10) || 0)
  const usedOn = result.rows[0]?.used_on ?? ''
  const remaining = Math.max(0, limit - used)
  return { limit, used: Math.min(used, limit), remaining, usedOn }
}

export async function consumeQuoteUrgentQuota(client: Queryable, actorUnionId: string, limit: number) {
  if (!Number.isInteger(limit) || limit <= 0) return null
  const result = await client.query<{ used_count: string }>(
    `INSERT INTO quote_urgent_daily_usage (actor_union_id, used_on, used_count, updated_at)
     VALUES ($1, ${BEIJING_TODAY_SQL}, 1, now())
     ON CONFLICT (actor_union_id, used_on)
     DO UPDATE SET used_count = quote_urgent_daily_usage.used_count + 1, updated_at = now()
     WHERE quote_urgent_daily_usage.used_count < $2
     RETURNING used_count::text AS used_count`,
    [actorUnionId, limit],
  )
  const used = Number.parseInt(result.rows[0]?.used_count ?? '', 10)
  if (!Number.isInteger(used) || used < 1) return null
  return { used, remaining: Math.max(0, limit - used) }
}

export async function enqueueQuoteUrgentNotifications(
  pool: Queryable,
  input: {
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    quoteId: string
    recipientUnionId: string | null | undefined
    actionUrl: string
  },
) {
  try {
    const recipients = uniqueUnionIds([input.recipientUnionId ?? ''], input.operatorUnionId)
    if (!recipients.length) return
    const audit = await pool.query<{ id: string }>(
      `SELECT id::text AS id
         FROM audit_logs
        WHERE entity_type = 'quote' AND entity_id = $1 AND action = 'quote.urgent'
        ORDER BY created_at DESC
        LIMIT 1`,
      [input.quoteId],
    )
    const auditId = audit.rows[0]?.id ?? input.quoteId
    const operatorName = input.operatorName?.trim() || '业务员'
    const body = `${operatorName} 催促尽快审核该报价。`
    for (const unionId of recipients) {
      const notification = await pool.query<{ id: string }>(
        `INSERT INTO notifications
           (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
         VALUES ($1, 'quote.urgent', '报价加急', $2, 'quote', $3, $4, 'workflow', 'feishu', 'pending', $5)
         ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
           SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
               action_url = EXCLUDED.action_url, read_at = NULL, feishu_status = 'pending'
         RETURNING id`,
        [unionId, body, input.quoteId, input.actionUrl, `quote.urgent:${input.quoteId}:${auditId}:${unionId}`],
      )
      const notificationId = notification.rows[0]?.id
      if (!notificationId) continue
      const outbox = await pool.query<{ id: string }>(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ('feishu.notification.quote.urgent', 'quote', $1, $2, $3)
         ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
         RETURNING id`,
        [input.quoteId, { quoteId: input.quoteId, notificationId }, `feishu.notification.quote.urgent:${notificationId}`],
      )
      await enqueueJob(pool, 'feishu.notification.quote.urgent', {
        quoteId: input.quoteId,
        notificationId,
        outboxId: outbox.rows[0]?.id,
      })
    }
  } catch {
    return
  }
}

