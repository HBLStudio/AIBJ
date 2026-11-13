import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { enqueueJob } from './job-enqueue.js'
import { supplierRosterSalesBlockedSql } from './supplier-roster-sales-policy.js'

export const SUPPLIER_DUPLICATE_JOB = 'supplier.roster.duplicates.check'
export const SUPPLIER_DUPLICATE_NOTICE = 'supplier.roster.duplicates'
type Queryable = Pick<Pool, 'query'>
export type SupplierDuplicate = { supplier: string; purchasers: string[]; rows: number }

export function supplierSummaryDate(now = new Date()) {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

export function nextSupplierSummary(now = new Date()) {
  const today = new Date(`${supplierSummaryDate(now)}T10:00:00+08:00`)
  return today.getTime() > now.getTime() ? today : new Date(today.getTime() + 86400000)
}

export async function loadSupplierDuplicates(db: Queryable): Promise<SupplierDuplicate[]> {
  const result = await db.query<{ supplier: string; purchasers: string[]; rows: string }>(
    `WITH assignments AS (
       SELECT BTRIM(r.payload #>> '{fields,供应商名称}') AS supplier,
              NULLIF(BTRIM(CASE WHEN jsonb_typeof(r.payload #> '{fields,采购员}') = 'array'
                THEN r.payload #>> '{fields,采购员,0}' ELSE r.payload #>> '{fields,采购员}' END), '') AS union_id
         FROM reference_records r WHERE r.category = $1 AND r.deleted_at IS NULL
     ) SELECT a.supplier, array_agg(DISTINCT COALESCE(u.name, a.union_id) ORDER BY COALESCE(u.name, a.union_id)) AS purchasers,
              COUNT(*)::text AS rows
         FROM assignments a LEFT JOIN users u ON u.feishu_union_id = a.union_id
        WHERE a.supplier <> '' AND a.union_id IS NOT NULL
        GROUP BY a.supplier HAVING COUNT(DISTINCT a.union_id) > 1 ORDER BY a.supplier`,
    [SUPPLIER_ROSTER_TABLE],
  )
  return result.rows.map((row) => ({ ...row, rows: Number(row.rows) }))
}

/** Both worker startup and the completed check ensure the next daily slot. */
export async function ensureSupplierDuplicateSchedule(pool: Queryable, now = new Date()) {
  const date = supplierSummaryDate(now)
  const dueToday = new Date(`${date}T10:00:00+08:00`)
  if (now >= dueToday) {
    await enqueueJob(pool, SUPPLIER_DUPLICATE_JOB, { summaryDate: date }, {
      availableAt: now, idempotencyKey: `${SUPPLIER_DUPLICATE_JOB}:${date}`,
    })
  }
  const next = nextSupplierSummary(now)
  const summaryDate = supplierSummaryDate(next)
  await enqueueJob(pool, SUPPLIER_DUPLICATE_JOB, { summaryDate }, {
    availableAt: next, idempotencyKey: `${SUPPLIER_DUPLICATE_JOB}:${summaryDate}`,
  })
  return next
}

export async function summarizeSupplierDuplicates(
  pool: Pool,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  options: { summaryDate?: string; deliveryAt?: Date | string } = {},
) {
  const summaryDate = options.summaryDate ?? supplierSummaryDate()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(summaryDate) || Number.isNaN(Date.parse(`${summaryDate}T00:00:00+08:00`))) throw new Error('supplier_summary_date_invalid')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`supplier-duplicate-summary:${summaryDate}`])
    const duplicates = await loadSupplierDuplicates(client)
    const notificationIds: string[] = []
    if (duplicates.length) {
      const editors = await client.query<{ union_id: string }>(
        `SELECT DISTINCT u.feishu_union_id AS union_id FROM users u
          WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM data_table_grants g WHERE g.union_id = u.feishu_union_id
                         AND g.category = $1 AND g.permission = 'edit')
            AND NOT ${supplierRosterSalesBlockedSql('u.id')}`, [SUPPLIER_ROSTER_TABLE])
      const actionUrl = new URL('/data', config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL)
      actionUrl.searchParams.set('table', SUPPLIER_ROSTER_TABLE)
      const detail = duplicates.slice(0, 20).map((item) => `• ${item.supplier}：${item.purchasers.join('、')}（${item.rows} 条记录）`).join('\n')
      const body = `${summaryDate}（北京时间）统计：发现 ${duplicates.length} 家同名供应商关联多个采购员。\n${detail}${duplicates.length > 20 ? '\n其余请打开花名册查看。' : ''}\n请核对并调整归属；相同名称且相同采购员的重复行不计入此预警。`
      for (const editor of editors.rows) {
        const result = await client.query<{ id: string }>(
          `INSERT INTO notifications (recipient_union_id, notification_type, title, body, entity_type,
             entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
           VALUES ($1, $2, '供应商重复归属预警', $3, 'reference_record', NULL, $4, 'supplier_roster', 'feishu', 'pending', $5)
           ON CONFLICT (recipient_union_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`,
          [editor.union_id, SUPPLIER_DUPLICATE_NOTICE, body, actionUrl.href, `supplier-roster-duplicates:${summaryDate}`])
        if (result.rows[0]) {
          notificationIds.push(result.rows[0].id)
          await enqueueJob(client, 'feishu.notification.supplier.roster', { notificationId: result.rows[0].id }, { availableAt: options.deliveryAt })
        }
      }
    }
    await client.query('COMMIT')
    return { summaryDate, duplicates, notificationIds }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}
