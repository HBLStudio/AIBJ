import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { enqueueLaborOutcomeNotifications, type LaborOutcomeKind } from './labor-outcome-notifications.js'

export type MissingLaborOutcomeKind = Extract<LaborOutcomeKind, 'approve' | 'supplier_contract'>

export type MissingLaborOutcomeRecipient = {
  labor_id: string
  record_id: string
  sku: string
  kind: MissingLaborOutcomeKind
  operator_name: string
  operator_union_id: string | null
  recipient_union_id: string
  recipient_name: string
}

function publicEntityUrl(config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>, path: string, id: string) {
  const base = (config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL).replace(/\/$/, '')
  return `${base}/${path}/${encodeURIComponent(id)}`
}

const missingLaborOutcomeSql = `
SELECT labor_id, record_id, sku, kind, operator_name, operator_union_id, recipient_union_id, recipient_name
  FROM (
    SELECT DISTINCT l.id::text AS labor_id,
           COALESCE(NULLIF(pq.feishu_record_id, ''), l.id::text) AS record_id,
           COALESCE(pq.payload->'fields'->>'SKU', '') AS sku,
           'approve'::text AS kind,
           COALESCE(NULLIF(actor.name, ''), '系统') AS operator_name,
           actor.feishu_union_id AS operator_union_id,
           quoter.feishu_union_id AS recipient_union_id,
           COALESCE(NULLIF(quoter.name, ''), quoter.feishu_union_id) AS recipient_name
      FROM labor_fee_confirmations l
      JOIN production_quotes pq ON pq.id = l.production_quote_id
      JOIN users quoter
        ON quoter.feishu_union_id = pq.effective_quoter_union_id
       AND quoter.is_active = true
      LEFT JOIN LATERAL (
        SELECT a.actor_id
          FROM audit_logs a
         WHERE a.entity_type = 'labor_fee_confirmation'
           AND a.entity_id = l.id
           AND a.action = 'labor.approve'
         ORDER BY a.created_at DESC
         LIMIT 1
      ) latest ON true
      LEFT JOIN users actor ON actor.id = latest.actor_id
     WHERE l.deleted_at IS NULL
       AND pq.deleted_at IS NULL
       AND pq.labor_status = '审核通过'
       AND quoter.feishu_union_id IS DISTINCT FROM actor.feishu_union_id
       AND NOT EXISTS (
         SELECT 1
           FROM notifications n
          WHERE n.recipient_union_id = quoter.feishu_union_id
            AND n.entity_type = 'labor_fee_confirmation'
            AND n.entity_id = l.id
            AND n.notification_type = 'labor.approve'
            AND n.delivery_channel = 'feishu'
            AND n.feishu_status IN ('sent', 'pending', 'retrying')
       )
    UNION ALL
    SELECT DISTINCT l.id::text AS labor_id,
           COALESCE(NULLIF(pq.feishu_record_id, ''), l.id::text) AS record_id,
           COALESCE(pq.payload->'fields'->>'SKU', '') AS sku,
           'supplier_contract'::text AS kind,
           COALESCE(NULLIF(actor.name, ''), '系统') AS operator_name,
           actor.feishu_union_id AS operator_union_id,
           purchaser.feishu_union_id AS recipient_union_id,
           COALESCE(NULLIF(purchaser.name, ''), purchaser.feishu_union_id) AS recipient_name
      FROM labor_fee_confirmations l
      JOIN production_quotes pq ON pq.id = l.production_quote_id
      JOIN users purchaser
        ON purchaser.feishu_union_id = pq.purchaser_union_id
       AND purchaser.is_active = true
      LEFT JOIN LATERAL (
        SELECT a.actor_id
          FROM audit_logs a
         WHERE a.entity_type = 'labor_fee_confirmation'
           AND a.entity_id = l.id
           AND a.action = 'labor.approve'
         ORDER BY a.created_at DESC
         LIMIT 1
      ) latest ON true
      LEFT JOIN users actor ON actor.id = latest.actor_id
     WHERE l.deleted_at IS NULL
       AND pq.deleted_at IS NULL
       AND pq.labor_status = '审核通过'
       AND purchaser.feishu_union_id IS DISTINCT FROM actor.feishu_union_id
       AND NOT EXISTS (
         SELECT 1
           FROM notifications n
          WHERE n.recipient_union_id = purchaser.feishu_union_id
            AND n.entity_type = 'labor_fee_confirmation'
            AND n.entity_id = l.id
            AND n.notification_type = 'labor.supplier_contract'
            AND n.delivery_channel = 'feishu'
            AND n.feishu_status IN ('sent', 'pending', 'retrying')
       )
  ) missing
 ORDER BY record_id, kind, recipient_union_id`

export async function listMissingLaborOutcomeRecipients(pool: Pick<Pool, 'query'>) {
  const result = await pool.query<MissingLaborOutcomeRecipient>(missingLaborOutcomeSql)
  return result.rows
}

export async function backfillMissingLaborOutcomeNotifications(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
) {
  const missing = await listMissingLaborOutcomeRecipients(pool)
  const grouped = new Map<string, {
    laborId: string
    recordId: string
    sku: string
    kind: MissingLaborOutcomeKind
    operatorName: string
    operatorUnionId: string | null
    recipients: string[]
    recipientNames: string[]
  }>()
  for (const row of missing) {
    const key = `${row.labor_id}:${row.kind}`
    const current = grouped.get(key) ?? {
      laborId: row.labor_id,
      recordId: row.record_id,
      sku: row.sku,
      kind: row.kind,
      operatorName: row.operator_name,
      operatorUnionId: row.operator_union_id,
      recipients: [],
      recipientNames: [],
    }
    current.recipients.push(row.recipient_union_id)
    current.recipientNames.push(row.recipient_name)
    grouped.set(key, current)
  }
  for (const item of grouped.values()) {
    const path = item.kind === 'supplier_contract' ? 'supplier-contracts' : 'labor-fee'
    await enqueueLaborOutcomeNotifications(pool, {
      kind: item.kind,
      operatorUnionId: item.operatorUnionId,
      operatorName: item.operatorName,
      laborId: item.laborId,
      actionUrl: publicEntityUrl(config, path, item.recordId),
      recipientUnionIds: item.recipients,
    })
  }
  const remaining = await listMissingLaborOutcomeRecipients(pool)
  return {
    missingBefore: missing.length,
    laborsEnqueued: new Set([...grouped.values()].map((item) => item.laborId)).size,
    kindsEnqueued: grouped.size,
    records: [...grouped.values()].map((item) => ({
      recordId: item.recordId,
      sku: item.sku,
      kind: item.kind,
      recipientCount: item.recipients.length,
      recipients: item.recipientNames,
    })),
    remaining: remaining.length,
    remainingRecords: [...new Set(remaining.map((row) => row.record_id))],
  }
}
