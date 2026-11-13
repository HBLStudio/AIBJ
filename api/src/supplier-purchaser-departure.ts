import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { SUPPLIER_ROSTER_PURCHASER_FIELD, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { scalarReferenceValue } from '../../shared/reference-data-fields.js'
import { enqueueJob } from './job-enqueue.js'
import { supplierRosterSalesBlockedSql } from './supplier-roster-sales-policy.js'

export async function clearDepartedSupplierPurchaser(pool: Pool, config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>, input: { unionId: string; name: string }) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const departed = await client.query(
      'SELECT id FROM users WHERE feishu_union_id = $1 AND is_active = false FOR UPDATE',
      [input.unionId],
    )
    if (!departed.rows.length) {
      await client.query('COMMIT')
      return 0
    }
    const affected = await client.query<{ id: string; business_id: string | null; payload: unknown; source_version: number | string }>(
      `SELECT id, business_id, payload, source_version
         FROM reference_records
        WHERE category = $1 AND deleted_at IS NULL
          AND (payload->'fields'->>$2 = $3 OR payload->'fields'->$2->>0 = $3)
        FOR UPDATE`,
      [SUPPLIER_ROSTER_TABLE, SUPPLIER_ROSTER_PURCHASER_FIELD, input.unionId],
    )
    if (!affected.rows.length) {
      await client.query('COMMIT')
      return 0
    }

    const editors = await client.query<{ union_id: string }>(
      `SELECT DISTINCT u.feishu_union_id AS union_id
         FROM users u
        WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM data_table_grants g WHERE g.union_id = u.feishu_union_id
                        AND g.category = $1 AND g.permission = 'edit')
          AND NOT ${supplierRosterSalesBlockedSql('u.id')}`,
      [SUPPLIER_ROSTER_TABLE],
    )

    const supplierNames: string[] = []
    for (const row of affected.rows) {
      const before = row.payload && typeof row.payload === 'object' ? row.payload : {}
      const payload = JSON.parse(JSON.stringify(before)) as Record<string, unknown>
      const fields = payload.fields && typeof payload.fields === 'object' && !Array.isArray(payload.fields)
        ? payload.fields as Record<string, unknown>
        : {}
      const nextFields = { ...fields, [SUPPLIER_ROSTER_PURCHASER_FIELD]: null }
      const nextPayload = { ...payload, fields: nextFields }
      const version = Number(row.source_version)
      const supplierName = scalarReferenceValue(fields['供应商名称']) || row.business_id || '未命名供应商'
      supplierNames.push(supplierName)
      const updated = await client.query(
        `UPDATE reference_records
            SET payload = $2::jsonb, source_version = source_version + 1,
                sync_status = 'pending', last_sync_error = NULL,
                updated_at = now(), updated_by_union_id = NULL
          WHERE id = $1 AND source_version = $3 AND deleted_at IS NULL`,
        [row.id, JSON.stringify(nextPayload), version],
      )
      if (!updated.rowCount) throw new Error('supplier_purchaser_departure_version_conflict')
      await client.query(
        `INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source)
         VALUES ('reference.update', 'reference_record', $1, $2::jsonb, $3::jsonb, 'contact_sync')`,
        [row.id, JSON.stringify(before), JSON.stringify(nextPayload)],
      )
      const outbox = await client.query<{ id: string }>(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ('feishu.reference.write', 'reference_record', $1, $2, $3) RETURNING id`,
        [row.id, { referenceId: row.id }, `supplier-purchaser-departed:${row.id}:${version + 1}`],
      )
      if (!outbox.rows[0]) throw new Error('supplier_purchaser_departure_outbox_missing')
      await enqueueJob(client, 'feishu.reference.write', { referenceId: row.id, outboxId: outbox.rows[0].id })
    }
    const batchKey = createHash('sha256').update(affected.rows.map((row) => `${row.id}:${row.source_version}`).sort().join(',')).digest('hex')
    const actionUrl = new URL('/data', config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL)
    actionUrl.searchParams.set('table', SUPPLIER_ROSTER_TABLE)
    for (const editor of editors.rows) {
      const notification = await client.query<{ id: string }>(
        `INSERT INTO notifications
           (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
         VALUES ($1, 'supplier.roster.purchaser_departed', '供应商采购员已离职，待重新指派', $2, 'reference_record', NULL,
                 $4, 'contact_sync', 'feishu', 'pending', $3)
         ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO NOTHING
         RETURNING id`,
        [editor.union_id, `${input.name}已离职，已自动清空 ${supplierNames.length} 家供应商的采购员：${supplierNames.slice(0, 8).join('、')}${supplierNames.length > 8 ? '等' : ''}。请在供应商花名册重新指派。`,
          `supplier-purchaser-departed:${input.unionId}:${batchKey}`, actionUrl.href],
      )
      if (notification.rows[0]) await enqueueJob(client, 'feishu.notification.supplier.roster', { notificationId: notification.rows[0].id })
    }
    await client.query('COMMIT')
    return affected.rows.length
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
