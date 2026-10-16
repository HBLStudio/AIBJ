import '../shared/load-env.js'
import { Pool } from 'pg'
import { loadConfig } from '../shared/config.js'
import {
  backfillMissingLaborOutcomeNotifications,
  listMissingLaborOutcomeRecipients,
} from '../api/src/labor-outcome-backfill.js'

const dryRun = process.argv.includes('--dry-run')
const config = loadConfig()
if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const pool = new Pool({ connectionString: config.DATABASE_URL })

try {
  const missing = await listMissingLaborOutcomeRecipients(pool)
  const records = missing.map((row) => ({
    recordId: row.record_id,
    sku: row.sku,
    kind: row.kind,
    recipient: row.recipient_name,
  }))
  process.stdout.write(`${JSON.stringify({
    dryRun,
    missingRecipients: missing.length,
    approve: missing.filter((row) => row.kind === 'approve').length,
    supplierContract: missing.filter((row) => row.kind === 'supplier_contract').length,
    records,
  }, null, 2)}\n`)
  if (dryRun) process.exit(0)
  const result = await backfillMissingLaborOutcomeNotifications(pool, config)
  process.stdout.write(`${JSON.stringify({
    laborsEnqueued: result.laborsEnqueued,
    kindsEnqueued: result.kindsEnqueued,
    records: result.records.map(({ recordId, sku, kind, recipientCount, recipients }) => ({
      recordId,
      sku,
      kind,
      recipientCount,
      recipients,
    })),
    remaining: result.remaining,
    remainingRecords: result.remainingRecords,
  }, null, 2)}\n`)
  if (result.remaining > 0) {
    process.stderr.write('Backfill left missing labor approve/supplier_contract Feishu notifications.\n')
    process.exitCode = 1
  }
} finally {
  await pool.end()
}
