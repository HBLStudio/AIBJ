import '../shared/load-env.js'
import pg from 'pg'

const jobIds = process.argv.slice(2)
if (jobIds.length !== 2 || jobIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error('usage: tsx scripts/retry-production-order-sync.ts <job-id> <job-id>')

const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
try {
  await client.query('BEGIN')
  const jobs = await client.query<{ id: string; order_id: string }>(
    `UPDATE jobs
     SET status = 'pending', available_at = now(), leased_until = NULL, lease_owner = NULL,
         last_error = NULL, dead_lettered_at = NULL, completed_at = NULL
     WHERE id = ANY($1::uuid[]) AND status = 'dead_letter'
     RETURNING id, payload->>'orderId' AS order_id`,
    [jobIds],
  )
  if (jobs.rowCount !== jobIds.length) throw new Error(`expected ${jobIds.length} dead-letter jobs, found ${jobs.rowCount}`)
  const outbox = await client.query<{ id: string; aggregate_id: string }>(
    `UPDATE outbox_messages
     SET status = 'pending', available_at = now(), leased_until = NULL, last_error = NULL, processed_at = NULL
     WHERE aggregate_id = ANY($1::uuid[]) AND topic = 'feishu.production_order.create'
     RETURNING id, aggregate_id`,
    [jobs.rows.map((job) => job.order_id)],
  )
  if (outbox.rowCount !== jobIds.length) throw new Error(`expected ${jobIds.length} production-order outbox rows, found ${outbox.rowCount}`)
  await client.query(
    `UPDATE production_orders SET sync_status = 'pending' WHERE id = ANY($1::uuid[])`,
    [jobs.rows.map((job) => job.order_id)],
  )
  await client.query('COMMIT')
  console.log(JSON.stringify({ jobs: jobs.rows, outbox: outbox.rows }))
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  throw error
} finally {
  await client.end()
}
