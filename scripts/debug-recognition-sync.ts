import '../shared/load-env.js'
import { Client } from 'pg'

const c = new Client({ connectionString: process.env.DATABASE_URL })
await c.connect()
const q = await c.query(`
  SELECT id, feishu_record_id, sync_status, version, updated_at,
         payload->'fields'->>'识别状态' AS recognition_status,
         payload->'fields'->>'识别结果' AS recognition_result,
         left(payload::text, 500) AS payload_head
  FROM quotes WHERE id = 'a15dec0a-b033-48c9-81b7-c043412f6a5f'
`)
console.log('QUOTE', JSON.stringify(q.rows[0], null, 2))
const events = await c.query(`
  SELECT event_id, record_id, event_type, status, attempts, received_at, processed_at, left(payload::text, 300) AS payload_head
  FROM inbound_events
  WHERE record_id = 'recvsZ9YYrwsXj' OR payload::text LIKE '%recvsZ9YYrwsXj%' OR payload::text LIKE '%a15dec0a%'
  ORDER BY received_at DESC
  LIMIT 20
`)
console.log('EVENTS', JSON.stringify(events.rows, null, 2))
const jobs = await c.query(`
  SELECT id, job_type, status, attempts, last_error, created_at, payload
  FROM jobs
  WHERE payload->>'recordId' = 'recvsZ9YYrwsXj' OR payload->>'quoteId' = 'a15dec0a-b033-48c9-81b7-c043412f6a5f'
  ORDER BY created_at DESC
`)
console.log('JOBS', JSON.stringify(jobs.rows, null, 2))
const recent = await c.query(`SELECT event_id, record_id, event_type, status, received_at FROM inbound_events ORDER BY received_at DESC LIMIT 10`)
console.log('RECENT_EVENTS', JSON.stringify(recent.rows, null, 2))
await c.end()
