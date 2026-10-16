import '../shared/load-env.js'
import { Client } from 'pg'

const c = new Client({ connectionString: process.env.DATABASE_URL })
await c.connect()
const recent = await c.query(`
  SELECT event_id, table_id, record_id, event_type, status, attempts, received_at, processed_at
  FROM inbound_events
  ORDER BY received_at DESC
  LIMIT 20
`)
console.log('EVENTS_COUNT', recent.rowCount)
console.log('EVENTS', JSON.stringify(recent.rows, null, 2))

const quote = await c.query(`
  SELECT id, feishu_record_id, sync_status, version, updated_at,
         payload->'fields'->'业务员' AS salesperson,
         payload->'fields'->>'识别状态' AS recognition_status
  FROM quotes
  WHERE feishu_record_id = 'recvsZ9YYrwsXj' OR id = 'a15dec0a-b033-48c9-81b7-c043412f6a5f'
`)
console.log('QUOTE', JSON.stringify(quote.rows, null, 2))

const jobs = await c.query(`
  SELECT id, job_type, status, attempts, last_error, created_at, payload
  FROM jobs
  WHERE created_at > now() - interval '2 hours'
  ORDER BY created_at DESC
  LIMIT 20
`)
console.log('RECENT_JOBS', JSON.stringify(jobs.rows, null, 2))
await c.end()
