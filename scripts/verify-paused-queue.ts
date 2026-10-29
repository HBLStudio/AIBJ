import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { DUE_QUEUE_JOB_SQL, residualInboundEventSql } from '../shared/operations-health.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const client = new Client({ connectionString: process.env.DATABASE_URL, statement_timeout: 10_000 })
await client.connect()
try {
  await client.query('BEGIN')
  await client.query('CREATE TEMP TABLE jobs (id text PRIMARY KEY, status text, available_at timestamptz, created_at timestamptz, payload jsonb) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE inbound_events (event_id text, record_id text, status text) ON COMMIT DROP')
  const fixtures = [
    ['paused-pending', 'pending', 'infinity', 7_200],
    ['paused-retrying', 'retrying', 'infinity', 7_200],
    ['paused-running', 'running', 'infinity', 7_200],
    ['due-pending', 'pending', '-1 minute', 60],
    ['scheduled-pending', 'pending', '1 day', 60],
    ['due-retrying', 'retrying', '-1 minute', 60],
    ['cooling-retrying', 'retrying', '5 minutes', 60],
    ['live-running', 'running', '-1 minute', 60],
    ['completed', 'completed', '-1 minute', 60],
  ] as const
  for (const [id, status, due, age] of fixtures) {
    await client.query(
      "INSERT INTO pg_temp.jobs VALUES ($1,$2,CASE WHEN $3='infinity' THEN 'infinity'::timestamptz ELSE now()+$3::interval END,now()-$4*interval '1 second',$5)",
      [id, status, due, age, { eventId: id, recordId: id }],
    )
    await client.query('INSERT INTO pg_temp.inbound_events VALUES ($1,$1,$2)', [id, 'pending'])
  }
  await client.query("INSERT INTO pg_temp.inbound_events VALUES ('orphan','orphan','pending')")
  const active = await client.query<{ id: string }>(
    "SELECT id FROM pg_temp.jobs WHERE status IN ('pending','retrying','running') AND " + DUE_QUEUE_JOB_SQL + ' ORDER BY id',
  )
  assert.deepEqual(active.rows.map(row => row.id), ['cooling-retrying', 'due-pending', 'due-retrying', 'live-running'])
  const oldest = await client.query<{ seconds: number }>(
    "SELECT EXTRACT(EPOCH FROM now()-min(created_at))::int AS seconds FROM pg_temp.jobs WHERE status IN ('pending','retrying','running') AND " + DUE_QUEUE_JOB_SQL,
  )
  assert.equal(oldest.rows[0]?.seconds, 60, 'paused tasks must not extend oldest active age')
  const inbound = await client.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM pg_temp.jobs WHERE status IN ('pending','retrying','running') AND NULLIF(payload->>'eventId','') IS NOT NULL AND " + DUE_QUEUE_JOB_SQL,
  )
  assert.equal(inbound.rows[0]?.count, 4)
  const residual = await client.query<{ event_id: string }>(
    'SELECT e.event_id FROM pg_temp.inbound_events e WHERE ' + residualInboundEventSql('e') + ' ORDER BY e.event_id',
  )
  assert.deepEqual(residual.rows.map(row => row.event_id), ['completed', 'orphan'], 'paused and scheduled events with existing jobs are not historical leftovers')
  await client.query('ROLLBACK')
  console.info('Paused queue verification passed: 9 task cases, oldest age, inbound count and true residuals; temporary transaction rolled back.')
} catch (error) {
  await client.query('ROLLBACK')
  throw error
} finally {
  await client.end()
}
