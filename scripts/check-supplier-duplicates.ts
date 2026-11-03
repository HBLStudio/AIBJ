import '../shared/load-env.js'
import { loadConfig } from '../shared/config.js'
import { createDbPool } from '../shared/db.js'
import { loadSupplierDuplicates, summarizeSupplierDuplicates } from '../api/src/supplier-roster-duplicates.js'
import { sendBusinessNotification } from '../api/src/feishu-business-notifications.js'
import { withJobExecutionLock } from '../worker/src/job-execution-lock.js'

// A bounded one-off run can deliver today's authorized summary without deploying a new Worker.
const config = loadConfig()
if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required')
const pool = createDbPool(config.DATABASE_URL, 3)
try {
  const send = process.argv.includes('--send')
  if (!send) {
    console.log(JSON.stringify({ duplicates: await loadSupplierDuplicates(pool), mode: 'read-only; pass --send for delivery' }))
  } else {
    const result = await summarizeSupplierDuplicates(pool, config, { deliveryAt: 'infinity' })
    let sent = 0, failed = 0
    const pending = await pool.query<{ id: string }>(`SELECT id FROM notifications
      WHERE notification_type = 'supplier.roster.duplicates' AND dedupe_key = $1
        AND feishu_message_id IS NULL AND delivery_channel = 'feishu'`, [`supplier-roster-duplicates:${result.summaryDate}`])
    for (const row of pending.rows) {
      try {
        const delivered = await withJobExecutionLock(pool, { id: row.id, job_type: 'feishu.notification.supplier.roster', payload: { notificationId: row.id } }, async () => {
          await sendBusinessNotification(pool, config, row.id, ['supplier.roster.duplicates'])
          await pool.query(`UPDATE jobs SET status = 'completed', completed_at = now(), last_error = NULL
            WHERE job_type = 'feishu.notification.supplier.roster' AND payload->>'notificationId' = $1 AND status IN ('pending', 'retrying')`, [row.id])
        })
        if (delivered) sent++
      } catch (error) {
        failed++
        const message = error instanceof Error ? error.message : 'supplier_summary_delivery_failed'
        await pool.query("UPDATE notifications SET feishu_status = 'failed' WHERE id = $1 AND feishu_message_id IS NULL", [row.id])
        await pool.query(`UPDATE jobs SET last_error = $2 WHERE job_type = 'feishu.notification.supplier.roster'
          AND payload->>'notificationId' = $1 AND status IN ('pending', 'retrying')`, [row.id, message])
        console.error(JSON.stringify({ notificationId: row.id, error: message }))
      }
    }
    console.log(JSON.stringify({ ...result, sent, failed, note: 'One-off delivery; daily Worker schedule requires code release.' }))
    if (failed) process.exitCode = 1
  }
} finally { await pool.end() }
