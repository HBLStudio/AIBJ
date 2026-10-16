import '../shared/load-env.js'
import pg from 'pg'

const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
await c.connect()
const quotes = await c.query(`
  SELECT id, feishu_record_id, sync_status, version, created_at, updated_at,
         payload->'fields'->>'产品描述' AS description
  FROM quotes
  WHERE deleted_at IS NULL
  ORDER BY created_at DESC
`)
console.log('QUOTES', JSON.stringify(quotes.rows, null, 2))
const outbox = await c.query(`
  SELECT id, topic, status, attempts, created_at, payload
  FROM outbox_messages
  ORDER BY created_at DESC
  LIMIT 20
`)
console.log('OUTBOX', JSON.stringify(outbox.rows, null, 2))
const jobs = await c.query(`
  SELECT id, job_type, status, attempts, last_error, created_at, payload
  FROM jobs
  ORDER BY created_at DESC
  LIMIT 20
`)
console.log('JOBS', JSON.stringify(jobs.rows, null, 2))
await c.end()
