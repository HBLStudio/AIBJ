import '../shared/load-env.js'
import { Pool } from 'pg'
import { loadConfig } from '../shared/config.js'
import {
  backfillMissingLaborSubmitReviewNotifications,
  listMissingLaborSubmitReviewRecipients,
} from '../api/src/labor-notifications.js'

const dryRun = process.argv.includes('--dry-run')
const config = loadConfig()
if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const pool = new Pool({ connectionString: config.DATABASE_URL })

try {
  const missing = await listMissingLaborSubmitReviewRecipients(pool)
  const records = [...new Map(missing.map((row) => [row.record_id, { recordId: row.record_id, sku: row.sku, recipientCount: 0 }])).values()]
  for (const row of missing) {
    const record = records.find((item) => item.recordId === row.record_id)
    if (record) record.recipientCount += 1
  }
  process.stdout.write(`${JSON.stringify({
    dryRun,
    missingRecipients: missing.length,
    records,
  }, null, 2)}\n`)
  if (dryRun) process.exit(0)
  const result = await backfillMissingLaborSubmitReviewNotifications(pool, config)
  process.stdout.write(`${JSON.stringify({
    laborsEnqueued: result.laborsEnqueued,
    records: result.records,
    remaining: result.remaining,
    remainingRecords: result.remainingRecords,
  }, null, 2)}\n`)
  if (result.remaining > 0) {
    process.stderr.write('Backfill left missing labor.submit_review Feishu notifications.\n')
    process.exitCode = 1
  }
} finally {
  await pool.end()
}
