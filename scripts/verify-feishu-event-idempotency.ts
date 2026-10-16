import '../shared/load-env.js'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { createDbPool } from '../shared/db.js'
import { buildApp } from '../api/src/app.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const marker = randomUUID()
const eventId = `verify-event-${marker}`
const tableId = `verify-table-${marker}`
const baseToken = `verify-base-${marker}`
const recordId = `verify-record-${marker}`
const config = loadConfig({
  ...process.env,
  NODE_ENV: 'test',
  FEISHU_EVENT_VERIFICATION_TOKEN: `verify-token-${marker}`,
  FEISHU_QUOTE_BASE_TOKEN: baseToken,
  FEISHU_QUOTE_TABLE_ID: tableId,
})
const client = new Client({ connectionString: process.env.DATABASE_URL })
const pool = createDbPool(process.env.DATABASE_URL, 4)

try {
  await client.connect()
  const app = await buildApp(config, pool)
  try {
    const payload = {
      header: { event_id: eventId, event_type: 'drive.file.bitable_record_changed_v1', token: config.FEISHU_EVENT_VERIFICATION_TOKEN },
      event: { file_token: baseToken, table_id: tableId, revision: '1', action_list: [{ record_id: recordId, record_edited: {} }] },
    }
    const first = await app.inject({ method: 'POST', url: '/api/webhooks/feishu/events', payload })
    const second = await app.inject({ method: 'POST', url: '/api/webhooks/feishu/events', payload })
    if (first.statusCode !== 200 || second.statusCode !== 200) throw new Error(`duplicate event requests returned ${first.statusCode}/${second.statusCode}`)

    const inbound = await client.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM inbound_events WHERE event_id = $1 AND table_id = $2 AND record_id = $3',
      [eventId, tableId, recordId],
    )
    const jobs = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM jobs WHERE job_type = 'feishu.quote.sync' AND payload->>'eventId' = $1 AND payload->>'recordId' = $2`,
      [eventId, recordId],
    )
    const syncRecords = await client.query<{ count: string; event_name?: string }>(
      `SELECT count(*)::text AS count FROM feishu_sync_records WHERE event_id = $1 AND table_id = $2 AND record_id = $3`,
      [eventId, tableId, recordId],
    )
    const inboundCount = Number(inbound.rows[0]?.count ?? 0)
    const jobCount = Number(jobs.rows[0]?.count ?? 0)
    const syncCount = Number(syncRecords.rows[0]?.count ?? 0)
    if (inboundCount !== 1 || jobCount !== 1 || syncCount !== 1) {
      throw new Error(`duplicate event was not idempotent: inbound=${inboundCount}, jobs=${jobCount}, syncRecords=${syncCount}`)
    }
    console.info(JSON.stringify({ ok: true, firstStatus: first.statusCode, secondStatus: second.statusCode, inboundCount, jobCount, syncCount }))
  } finally {
    await app.close()
  }
} finally {
  await client.query('DELETE FROM jobs WHERE job_type = $1 AND payload->>\'eventId\' = $2', ['feishu.quote.sync', eventId]).catch(() => undefined)
  await client.query('DELETE FROM inbound_events WHERE event_id = $1 AND table_id = $2 AND record_id = $3', [eventId, tableId, recordId]).catch(() => undefined)
  await client.query('DELETE FROM feishu_sync_records WHERE event_id = $1 AND table_id = $2 AND record_id = $3', [eventId, tableId, recordId]).catch(() => undefined)
  await client.end().catch(() => undefined)
  await pool.end().catch(() => undefined)
}
