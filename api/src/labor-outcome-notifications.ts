import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { uniqueUnionIds } from './comment-notifications.js'
import { notifyLaborContractStatusChange, shouldUseContractChangeForLaborApprove } from './contract-change-notifications.js'
import { enqueueJob } from './job-enqueue.js'
import { loadExtraContractNotifyUnionIds, supplierMatchesExtraContractNotify } from './supplier-contract-extra-notify.js'

export const laborOutcomeJobTypes = {
  approve: 'feishu.notification.labor.approve',
  return: 'feishu.notification.labor.return',
  return_to_follower: 'feishu.notification.labor.return_to_follower',
  supplier_contract: 'feishu.notification.labor.supplier_contract',
} as const

export type LaborOutcomeKind = keyof typeof laborOutcomeJobTypes

const outcomeCopy: Record<LaborOutcomeKind, {
  type: string
  title: string
  auditAction: string
  body: (name: string, reason?: string) => string
}> = {
  approve: {
    type: 'labor.approve',
    title: '工费已确认',
    auditAction: 'labor.approve',
    body: (name) => `${name} 已审核通过工费。`,
  },
  return: {
    type: 'labor.return',
    title: '工费已退回',
    auditAction: 'labor.return',
    body: (name, reason) => reason ? `${name} 已退回工费。\n原因：${reason}` : `${name} 已退回工费。`,
  },
  return_to_follower: {
    type: 'labor.return_to_follower',
    title: '工费已退回跟单',
    auditAction: 'labor.return_to_follower',
    body: (name, reason) => reason ? `${name} 已退回跟单。\n原因：${reason}` : `${name} 已退回跟单。`,
  },
  supplier_contract: {
    type: 'labor.supplier_contract',
    title: '工费已进入合同下单',
    auditAction: 'labor.approve',
    body: (name) => `${name} 已审核通过工费，请及时下发合同。`,
  },
}

async function latestAuditId(pool: Pick<Pool, 'query'>, laborId: string, action: string) {
  const audit = await pool.query<{ id: string }>(
    `SELECT id::text AS id
       FROM audit_logs
      WHERE entity_type = 'labor_fee_confirmation' AND entity_id = $1 AND action = $2
      ORDER BY created_at DESC
      LIMIT 1`,
    [laborId, action],
  )
  return audit.rows[0]?.id
}

export async function enqueueLaborOutcomeNotifications(
  pool: Pick<Pool, 'query'>,
  input: {
    kind: LaborOutcomeKind
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    laborId: string
    actionUrl: string
    recipientUnionIds?: Array<string | null | undefined>
    reason?: string | null
  },
) {
  const recipients = uniqueUnionIds(input.recipientUnionIds ?? [], input.operatorUnionId)
  if (!recipients.length || !input.actionUrl) return
  const copy = outcomeCopy[input.kind]
  const jobType = laborOutcomeJobTypes[input.kind]
  const auditId = await latestAuditId(pool, input.laborId, copy.auditAction) ?? input.laborId
  const operatorName = input.operatorName?.trim() || '系统'
  const reason = input.reason?.trim()
  const body = copy.body(operatorName, reason)
  for (const unionId of recipients) {
    const notification = await pool.query<{ id: string }>(
      `INSERT INTO notifications
         (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
       VALUES ($1, $2, $3, $4, 'labor_fee_confirmation', $5, $6, 'workflow', 'feishu', 'pending', $7)
       ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
         SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
             action_url = EXCLUDED.action_url, read_at = NULL, feishu_status = 'pending', feishu_message_id = NULL
       RETURNING id`,
      [unionId, copy.type, copy.title, body, input.laborId, input.actionUrl, `${copy.type}:${input.laborId}:${auditId}:${unionId}`],
    )
    const notificationId = notification.rows[0]?.id
    if (!notificationId) continue
    const outbox = await pool.query<{ id: string }>(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
       VALUES ($1, 'labor_fee_confirmation', $2, $3, $4)
       ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
       RETURNING id`,
      [jobType, input.laborId, { laborId: input.laborId, notificationId }, `${jobType}:${notificationId}`],
    )
    await enqueueJob(pool, jobType, {
      laborId: input.laborId,
      notificationId,
      outboxId: outbox.rows[0]?.id,
    })
  }
}

export async function enqueueLaborSuccessFeishu(
  pool: Pick<Pool, 'query'>,
  input: {
    action: string
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    laborId: string
    productionQuoteId?: string | null
    feishuRecordId?: string | null
    actionUrl: string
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
  },
) {
  try {
    if (input.action === 'approve') {
      await enqueueLaborOutcomeNotifications(pool, {
        kind: 'approve',
        operatorUnionId: input.operatorUnionId,
        operatorName: input.operatorName,
        laborId: input.laborId,
        actionUrl: input.actionUrl,
        recipientUnionIds: input.extraUnionIds,
      })
      if (input.config && shouldUseContractChangeForLaborApprove(input.beforeContractStatus, input.afterContractStatus)) {
        await notifyLaborContractStatusChange(pool, input.config, {
          action: 'approve',
          beforeContractStatus: input.beforeContractStatus,
          afterContractStatus: input.afterContractStatus,
          operatorUnionId: input.operatorUnionId,
          operatorName: input.operatorName,
          actedAt: input.actedAt,
          auditId: input.auditId,
          reason: input.reason,
          laborId: input.laborId,
          productionQuoteId: input.productionQuoteId,
          feishuRecordId: input.feishuRecordId,
          purchaserUnionId: input.purchaserUnionId,
          supplierName: input.supplierName,
        })
      } else if (input.contractActionUrl) {
        const contractRecipients = [input.purchaserUnionId]
        if (supplierMatchesExtraContractNotify(input.supplierName)) {
          try {
            contractRecipients.push(...await loadExtraContractNotifyUnionIds(pool))
          } catch {
            // Extra CC must not block the purchaser card.
          }
        }
        await enqueueLaborOutcomeNotifications(pool, {
          kind: 'supplier_contract',
          operatorUnionId: input.operatorUnionId,
          operatorName: input.operatorName,
          laborId: input.laborId,
          actionUrl: input.contractActionUrl,
          recipientUnionIds: contractRecipients,
        })
      }
      return true
    }
    if (input.action === 'withdraw_approval' || input.action === 'update_labor') {
      if (input.config) {
        await notifyLaborContractStatusChange(pool, input.config, {
          action: input.action,
          beforeContractStatus: input.beforeContractStatus,
          afterContractStatus: input.afterContractStatus ?? '已撤回',
          operatorUnionId: input.operatorUnionId,
          operatorName: input.operatorName,
          actedAt: input.actedAt,
          auditId: input.auditId,
          reason: input.reason,
          laborId: input.laborId,
          productionQuoteId: input.productionQuoteId,
          feishuRecordId: input.feishuRecordId,
          purchaserUnionId: input.purchaserUnionId,
          supplierName: input.supplierName,
        })
      }
      return input.action === 'update_labor'
    }
    if (input.action === 'return' || input.action === 'return_to_follower') {
      await enqueueLaborOutcomeNotifications(pool, {
        kind: input.action,
        operatorUnionId: input.operatorUnionId,
        operatorName: input.operatorName,
        laborId: input.laborId,
        actionUrl: input.actionUrl,
        recipientUnionIds: input.extraUnionIds,
        reason: input.reason,
      })
      return true
    }
    return false
  } catch {
    return input.action === 'approve' || input.action === 'return' || input.action === 'return_to_follower' || input.action === 'update_labor'
  }
}
