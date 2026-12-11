import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { uniqueUnionIds } from './comment-notifications.js'
import { enqueueJob } from './job-enqueue.js'
import { enqueueLaborSuccessFeishu } from './labor-outcome-notifications.js'
import { firstAssignedPerson } from './new-quote-fields.js'
import { resultNotification, writeNotification } from './notification-writer.js'
import { resolveLocalPeople } from './user-profiles.js'

export const laborActionLabels = {
  save: '保存工费',
  submit_review: '提交审核',
  urgent: '加急',
  withdraw_review: '撤回审核',
  withdraw_approval: '撤回审核',
  approve: '审核通过',
  return: '退回报价',
  return_to_follower: '退回跟单',
  update_labor: '更新工费',
  increase_labor: '涨价工费',
} as const

export type LaborNotifyAction = keyof typeof laborActionLabels

export function laborEntityUrl(config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>, id: string) {
  const base = (config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL).replace(/\/$/, '')
  return `${base}/labor-fee/${encodeURIComponent(id)}`
}

export async function loadActiveBossUnionIds(pool: Pick<Pool, 'query'>) {
  const result = await pool.query<{ feishu_union_id: string }>(
    `SELECT DISTINCT u.feishu_union_id
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'boss'
      WHERE u.is_active = true AND u.name = '吴缺' AND u.feishu_union_id IS NOT NULL
        AND u.feishu_union_id NOT LIKE 'ou_%'`,
  )
  return result.rows.map((row) => row.feishu_union_id)
}

export async function laborFollowerUnionId(pool: Pick<Pool, 'query'>, fields: unknown) {
  const record = fields && typeof fields === 'object' && !Array.isArray(fields) ? fields as Record<string, unknown> : {}
  const person = firstAssignedPerson(record.跟单员)
  if (!person) return null
  const existing = person.unionId.trim()
  if (existing) return existing
  await resolveLocalPeople(pool as Pool, [person])
  return person.unionId?.trim() || null
}

export async function extraLaborRecipients(
  pool: Pick<Pool, 'query'>,
  action: string,
  assignedQuoterUnionId: string | null | undefined,
  followerUnionId?: string | null,
) {
  if (action === 'submit_review' || action === 'withdraw_review' || action === 'urgent') return loadActiveBossUnionIds(pool)
  if (action === 'approve' || action === 'withdraw_approval') return assignedQuoterUnionId ? [assignedQuoterUnionId] : []
  if (action === 'return') return uniqueUnionIds([assignedQuoterUnionId, followerUnionId])
  if (action === 'return_to_follower' && followerUnionId) return [followerUnionId]
  return []
}

export async function notifyLaborResult(
  pool: Pick<Pool, 'query'>,
  input: {
    operatorUnionId: string | null | undefined
    action: string
    ok: boolean
    entityId?: string | null
    actionUrl?: string | null
    detail?: string
    extraUnionIds?: string[]
    label: string
  },
) {
  try {
    if (!input.ok) return
    const operator = input.operatorUnionId?.trim()
    for (const extra of input.extraUnionIds ?? []) {
      if (!extra || extra === operator) continue
      await writeNotification(pool, resultNotification({
        recipientUnionId: extra,
        action: `labor.${input.action}`,
        label: input.label,
        ok: true,
        entityId: input.entityId,
        actionUrl: input.actionUrl,
        detail: input.detail,
        entityType: 'labor_fee_confirmation',
      }))
    }
  } catch {
    return
  }
}

export function shouldNotifyLaborOrderCreated(action: string | undefined) {
  return action === 'added'
}

export function shouldSuppressLaborOrderCreatedNotification(input: {
  skipLaborConfirmation: boolean
  productionQuoteStatus?: string | null
  laborConfirmationStatus?: string | null
}) {
  return input.skipLaborConfirmation
    || input.productionQuoteStatus !== '报价处理'
    || input.laborConfirmationStatus !== '报价处理'
}

export async function enqueueLaborOrderCreatedNotification(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  feishuRecordId: string,
) {
  const recordId = feishuRecordId.trim()
  if (!recordId) return { enqueued: false, reason: 'missing_record_id' as const }
  const row = await pool.query<{
    labor_id: string
    feishu_record_id: string | null
    effective_quoter_union_id: string | null
    source_production_quote_id: string | null
    labor_status: string | null
    labor_confirmation_status: string | null
    skip_labor_confirmation: boolean
  }>(
    `SELECT l.id::text AS labor_id,
            pq.feishu_record_id,
            pq.effective_quoter_union_id,
            pq.source_production_quote_id,
            pq.labor_status,
            l.status AS labor_confirmation_status,
            (CASE WHEN po.payload->>'skipLaborConfirmation' = 'true' THEN true WHEN po.payload->>'skipLaborConfirmation' = 'false' THEN false ELSE COALESCE(po.payload->>'laborFlow' IN ('直接合同下单', '否'), false) END) AS skip_labor_confirmation
       FROM production_quotes pq
       JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
       LEFT JOIN production_orders po ON po.feishu_record_id = pq.production_record_id AND po.deleted_at IS NULL
      WHERE pq.feishu_record_id = $1 AND pq.deleted_at IS NULL
      LIMIT 1`,
    [recordId],
  )
  const labor = row.rows[0]
  if (!labor) return { enqueued: false, reason: 'labor_not_found' as const }
  if (labor.source_production_quote_id) return { enqueued: false, reason: 'increase_labor' as const }
  if (shouldSuppressLaborOrderCreatedNotification({
    skipLaborConfirmation: labor.skip_labor_confirmation,
    productionQuoteStatus: labor.labor_status,
    laborConfirmationStatus: labor.labor_confirmation_status,
  })) {
    return { enqueued: false, reason: labor.skip_labor_confirmation ? 'labor_skipped' as const : 'labor_not_pending' as const }
  }
  const recipient = labor.effective_quoter_union_id?.trim()
  if (!recipient) return { enqueued: false, reason: 'quoter_missing' as const }
  const actionUrl = laborEntityUrl(config, labor.feishu_record_id || labor.labor_id)
  const dedupeKey = `labor.order_created:${labor.labor_id}:${recipient}`
  const notification = await pool.query<{ id: string }>(
    `INSERT INTO notifications
       (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
     VALUES ($1, 'labor.order_created', '工费待处理', $2, 'labor_fee_confirmation', $3, $4, 'workflow', 'feishu', 'pending', $5)
     ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO NOTHING
     RETURNING id`,
    [recipient, '跟单已提交一条工费确认，请及时处理。', labor.labor_id, actionUrl, dedupeKey],
  )
  let notificationId = notification.rows[0]?.id
  if (!notificationId) {
    const existing = await pool.query<{ id: string; feishu_status: string | null; feishu_message_id: string | null }>(
      `SELECT id::text AS id, feishu_status, feishu_message_id
         FROM notifications
        WHERE recipient_union_id = $1 AND dedupe_key = $2
        LIMIT 1`,
      [recipient, dedupeKey],
    )
    const existingRow = existing.rows[0]
    if (!existingRow || existingRow.feishu_message_id || existingRow.feishu_status === 'sent') {
      return { enqueued: false, reason: 'already_notified' as const }
    }
    notificationId = existingRow.id
  }
  const outbox = await pool.query<{ id: string }>(
    `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
     VALUES ('feishu.notification.labor.order_created', 'labor_fee_confirmation', $1, $2, $3)
     ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
     RETURNING id`,
    [labor.labor_id, { laborId: labor.labor_id, notificationId }, `feishu.notification.labor.order_created:${notificationId}`],
  )
  await enqueueJob(pool, 'feishu.notification.labor.order_created', {
    laborId: labor.labor_id,
    notificationId,
    outboxId: outbox.rows[0]?.id,
  })
  return { enqueued: true as const, laborId: labor.labor_id, notificationId }
}

export async function enqueueLaborSubmitReviewNotifications(
  pool: Pick<Pool, 'query'>,
  input: {
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    laborId: string
    actionUrl: string
    extraUnionIds?: string[]
    urgent?: boolean
  },
) {
  try {
    const recipients = uniqueUnionIds(input.extraUnionIds ?? await loadActiveBossUnionIds(pool), input.operatorUnionId)
    if (!recipients.length) return
    const audit = await pool.query<{ id: string }>(
      `SELECT id::text AS id
         FROM audit_logs
        WHERE entity_type = 'labor_fee_confirmation' AND entity_id = $1 AND action = 'labor.submit_review'
        ORDER BY created_at DESC
        LIMIT 1`,
      [input.laborId],
    )
    const auditId = audit.rows[0]?.id ?? input.laborId
    const operatorName = input.operatorName?.trim() || '报价员'
    const urgent = input.urgent === true
    const title = urgent ? '工费待审核（加急）' : '工费待审核'
    const body = urgent
      ? `${operatorName} 已加急提交一条工费，请尽快审核。`
      : `${operatorName} 已提交一条工费，请及时审核。`
    for (const unionId of recipients) {
      const notification = await pool.query<{ id: string }>(
        `INSERT INTO notifications
           (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
         VALUES ($1, 'labor.submit_review', $2, $3, 'labor_fee_confirmation', $4, $5, 'workflow', 'feishu', 'pending', $6)
         ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
           SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
               action_url = EXCLUDED.action_url, read_at = NULL, feishu_status = 'pending', feishu_message_id = NULL
         RETURNING id`,
        [unionId, title, body, input.laborId, input.actionUrl, `labor.submit_review:${input.laborId}:${auditId}:${unionId}`],
      )
      const notificationId = notification.rows[0]?.id
      if (!notificationId) continue
      const outbox = await pool.query<{ id: string }>(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ('feishu.notification.labor.submit_review', 'labor_fee_confirmation', $1, $2, $3)
         ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
         RETURNING id`,
        [input.laborId, { laborId: input.laborId, notificationId, urgent }, `feishu.notification.labor.submit_review:${notificationId}`],
      )
      await enqueueJob(pool, 'feishu.notification.labor.submit_review', {
        laborId: input.laborId,
        notificationId,
        outboxId: outbox.rows[0]?.id,
        urgent,
      })
    }
  } catch {
    return
  }
}

export async function notifyLaborSuccess(
  pool: Pick<Pool, 'query'>,
  input: {
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    action: string
    entityId: string
    productionQuoteId?: string | null
    feishuRecordId?: string | null
    actionUrl?: string | null
    extraUnionIds?: string[]
    purchaserUnionId?: string | null
    supplierName?: string | null
    contractActionUrl?: string | null
    beforeContractStatus?: string | null
    afterContractStatus?: string | null
    actedAt?: Date | string
    auditId?: string | null
    config?: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>
    reason?: string | null
    label: string
    urgent?: boolean
  },
) {
  if (input.action === 'submit_review') {
    await enqueueLaborSubmitReviewNotifications(pool, {
      operatorUnionId: input.operatorUnionId,
      operatorName: input.operatorName,
      laborId: input.entityId,
      actionUrl: input.actionUrl ?? '',
      extraUnionIds: input.extraUnionIds,
      urgent: input.urgent,
    })
    return
  }
  if (await enqueueLaborSuccessFeishu(pool, {
    action: input.action,
    operatorUnionId: input.operatorUnionId,
    operatorName: input.operatorName,
    laborId: input.entityId,
    productionQuoteId: input.productionQuoteId,
    feishuRecordId: input.feishuRecordId,
    actionUrl: input.actionUrl ?? '',
    extraUnionIds: input.extraUnionIds,
    purchaserUnionId: input.purchaserUnionId,
    supplierName: input.supplierName,
    contractActionUrl: input.contractActionUrl,
    beforeContractStatus: input.beforeContractStatus,
    afterContractStatus: input.afterContractStatus,
    actedAt: input.actedAt,
    auditId: input.auditId,
    config: input.config,
    reason: input.reason,
  })) return
  await notifyLaborResult(pool, { ...input, ok: true })
}

export type MissingLaborSubmitReviewRecipient = {
  labor_id: string
  record_id: string
  sku: string
  operator_name: string
  operator_union_id: string | null
  recipient_union_id: string
}

const missingLaborSubmitReviewSql = `
SELECT DISTINCT l.id::text AS labor_id,
       COALESCE(NULLIF(pq.feishu_record_id, ''), l.id::text) AS record_id,
       COALESCE(pq.payload->'fields'->>'SKU', '') AS sku,
       COALESCE(NULLIF(actor.name, ''), NULLIF(quoter.name, ''), '报价员') AS operator_name,
       actor.feishu_union_id AS operator_union_id,
       boss.feishu_union_id AS recipient_union_id
  FROM labor_fee_confirmations l
  JOIN production_quotes pq ON pq.id = l.production_quote_id
  JOIN users boss
    ON boss.is_active = true AND boss.feishu_union_id IS NOT NULL
  JOIN role_assignments ra ON ra.user_id = boss.id AND ra.is_active = true
  JOIN roles r ON r.id = ra.role_id AND r.code = 'boss'
  LEFT JOIN LATERAL (
    SELECT a.actor_id
      FROM audit_logs a
     WHERE a.entity_type = 'labor_fee_confirmation'
       AND a.entity_id = l.id
       AND a.action = 'labor.submit_review'
     ORDER BY a.created_at DESC
     LIMIT 1
  ) latest ON true
  LEFT JOIN users actor ON actor.id = latest.actor_id
  LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
 WHERE l.deleted_at IS NULL
   AND pq.deleted_at IS NULL
   AND pq.labor_status = '老板审核'
   AND boss.feishu_union_id IS DISTINCT FROM actor.feishu_union_id
   AND NOT EXISTS (
     SELECT 1
       FROM notifications n
      WHERE n.recipient_union_id = boss.feishu_union_id
        AND n.entity_type = 'labor_fee_confirmation'
        AND n.entity_id = l.id
        AND n.notification_type = 'labor.submit_review'
        AND n.delivery_channel = 'feishu'
        AND n.feishu_status IN ('sent', 'pending', 'retrying')
   )
 ORDER BY record_id, recipient_union_id`

export async function listMissingLaborSubmitReviewRecipients(pool: Pick<Pool, 'query'>) {
  const result = await pool.query<MissingLaborSubmitReviewRecipient>(missingLaborSubmitReviewSql)
  return result.rows
}

export async function backfillMissingLaborSubmitReviewNotifications(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
) {
  const missing = await listMissingLaborSubmitReviewRecipients(pool)
  const grouped = new Map<string, {
    laborId: string
    recordId: string
    sku: string
    operatorName: string
    operatorUnionId: string | null
    recipients: string[]
  }>()
  for (const row of missing) {
    const current = grouped.get(row.labor_id) ?? {
      laborId: row.labor_id,
      recordId: row.record_id,
      sku: row.sku,
      operatorName: row.operator_name,
      operatorUnionId: row.operator_union_id,
      recipients: [],
    }
    current.recipients.push(row.recipient_union_id)
    grouped.set(row.labor_id, current)
  }
  for (const item of grouped.values()) {
    await enqueueLaborSubmitReviewNotifications(pool, {
      operatorUnionId: item.operatorUnionId,
      operatorName: item.operatorName,
      laborId: item.laborId,
      actionUrl: laborEntityUrl(config, item.recordId),
      extraUnionIds: item.recipients,
    })
  }
  const remaining = await listMissingLaborSubmitReviewRecipients(pool)
  return {
    missingBefore: missing.length,
    laborsEnqueued: grouped.size,
    records: [...grouped.values()].map((item) => ({ recordId: item.recordId, sku: item.sku, recipientCount: item.recipients.length })),
    remaining: remaining.length,
    remainingRecords: [...new Set(remaining.map((row) => row.record_id))],
  }
}
