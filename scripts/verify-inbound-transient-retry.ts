import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { persistJobFailure } from '../worker/src/job-failure.js'
import { completeSiblingQuoteSyncJobs } from '../worker/src/inbound-sync-coalesce.js'
import { recoverTransientInboundReads } from '../worker/src/inbound-transient-recovery.js'
import { TRANSIENT_INBOUND_COOLDOWN_SQL } from '../worker/src/inbound-transient-retry.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const db = new Client({ connectionString: process.env.DATABASE_URL })
await db.connect()
try {
  // Unqualified application queries can only see these temporary tables.
  await db.query('SET search_path = pg_temp, pg_catalog')
  await db.query('SET statement_timeout = 8000')
  await db.query(`CREATE TEMP TABLE jobs (
    id uuid PRIMARY KEY, job_type text, payload jsonb, status text, attempts integer DEFAULT 0,
    max_attempts integer DEFAULT 6, available_at timestamptz DEFAULT now(),
    created_at timestamptz DEFAULT now() - interval '1 minute', completed_at timestamptz,
    leased_until timestamptz, lease_owner text, last_error text, dead_lettered_at timestamptz
  )`)
  await db.query(`CREATE TEMP TABLE inbound_events (
    event_id text, table_id text, record_id text, status text, attempts integer DEFAULT 0, processed_at timestamptz
  )`)
  await db.query(`CREATE TEMP TABLE feishu_sync_records (
    id uuid DEFAULT gen_random_uuid(), event_id text, table_id text, record_id text, status text,
    last_error text, completed_at timestamptz, updated_at timestamptz
  )`)
  await db.query(`CREATE TEMP TABLE audit_logs (
    id uuid DEFAULT gen_random_uuid(), action text, entity_type text, entity_id uuid,
    before_value jsonb, after_value jsonb, source text
  )`)

  async function seed(status: string, payload: Record<string, unknown>, error: string | null = null, jobType = 'feishu.quote.sync') {
    const id = randomUUID()
    await db.query(`INSERT INTO jobs(id,job_type,payload,status,last_error) VALUES ($1,$2,$3,$4,$5)`,
      [id, jobType, JSON.stringify(payload), status, error])
    return id
  }
  const error = 'Data not ready, please try again later'
  const payload = { eventId: 'evt-leader', recordId: 'rec-cooling', tableId: 'tbl-1', action: 'changed' }
  const leader = await seed('running', payload)
  await db.query(`UPDATE jobs SET lease_owner='worker-test', leased_until=now()+interval '1 minute', attempts=8 WHERE id=$1`, [leader])
  const sibling = await seed('pending', { ...payload, eventId: 'evt-sibling' })
  const otherTable = await seed('pending', { ...payload, tableId: 'tbl-2' })
  const deleted = await seed('pending', { ...payload, action: 'deleted' })
  const outbox = await seed('pending', { ...payload, outboxId: randomUUID() })
  await db.query(`INSERT INTO inbound_events(event_id,table_id,record_id,status) VALUES ('evt-leader','tbl-1','rec-cooling','pending')`)
  const result = await persistJobFailure(db as never, {
    id: leader, job_type: 'feishu.quote.sync', payload, attempts: 8, max_attempts: 6,
  }, new Error(error), 'worker-test')
  assert.equal(result.deadLetter, false)
  await db.query('BEGIN')
  const state = await db.query('SELECT id,status,last_error,available_at>now() AS delayed FROM jobs')
  assert.equal(state.rows.find((row) => row.id === sibling)?.delayed, true)
  for (const id of [otherTable, deleted, outbox]) assert.equal(state.rows.find((row) => row.id === id)?.delayed, false)

  const fresh = await seed('pending', { ...payload, eventId: 'evt-fresh' })
  async function canLease(id: string) {
    return (await db.query(`SELECT id FROM jobs AS queued_job WHERE id=$1 AND available_at<=now() AND ${TRANSIENT_INBOUND_COOLDOWN_SQL}`, [id])).rowCount === 1
  }
  assert.equal(await canLease(fresh), false)
  assert.equal(await canLease(otherTable), true)
  assert.equal(await canLease(deleted), true)
  assert.equal(await canLease(outbox), true)
  await db.query(`UPDATE jobs SET available_at=now()-interval '1 second' WHERE id=ANY($1::uuid[])`, [[leader, sibling]])
  assert.equal(await canLease(fresh), false, 'fresh events must not reset the existing exponential backoff')
  assert.equal(await canLease(leader), true)
  await db.query(`UPDATE jobs SET available_at=now()+interval '10 minutes' WHERE id=$1`, [sibling])

  const transientDead = await seed('dead_letter', { ...payload, eventId: 'evt-dead' }, error)
  const permanentDead = await seed('dead_letter', payload, 'RecordIdNotFound')
  const deletedDead = await seed('dead_letter', { ...payload, action: 'deleted' }, error)
  const formula = await seed('retrying', { ...payload, reason: 'formula_refresh' }, error)
  const newer = await seed('pending', payload)
  await db.query(`UPDATE jobs SET available_at=now()+interval '20 minutes' WHERE id=$1`, [formula])
  await db.query(`UPDATE jobs SET created_at=now()+interval '1 minute' WHERE id=$1`, [newer])
  await db.query(`INSERT INTO inbound_events(event_id,table_id,record_id,status) VALUES ('evt-dead','tbl-1','rec-cooling','failed')`)
  const completed = await completeSiblingQuoteSyncJobs(db as never, { jobId: leader, recordId: payload.recordId, createdBefore: new Date() })
  assert.ok(completed.some((job) => job.id === transientDead))
  assert.ok(completed.some((job) => job.id === sibling))
  for (const id of [permanentDead, deletedDead, formula, newer, outbox]) assert.ok(!completed.some((job) => job.id === id))
  assert.equal((await db.query(`SELECT status FROM inbound_events WHERE event_id='evt-dead'`)).rows[0]?.status, 'processed')

  const recoveryPayload = { eventId: 'evt-recover', tableId: 'tbl-3', recordId: 'rec-recover', action: 'changed' }
  const recoverId = await seed('dead_letter', recoveryPayload, error)
  await db.query('UPDATE jobs SET attempts=6, dead_lettered_at=now() WHERE id=$1', [recoverId])
  await db.query(`INSERT INTO inbound_events(event_id,table_id,record_id,status) VALUES ('evt-recover','tbl-3','rec-recover','failed')`)
  await db.query(`INSERT INTO feishu_sync_records(event_id,table_id,record_id,status,last_error) VALUES ('evt-recover','tbl-3','rec-recover','failed',$1)`, [error])
  for (const [badPayload, message, jobType] of [
    [{ ...recoveryPayload, recordId: '' }, error, 'feishu.quote.sync'],
    [{ ...recoveryPayload, action: 'deleted' }, error, 'feishu.quote.sync'],
    [{ ...recoveryPayload, outboxId: randomUUID() }, error, 'feishu.quote.sync'],
    [recoveryPayload, 'permission_denied', 'feishu.quote.sync'],
    [recoveryPayload, error, 'feishu.quote.create'],
  ] as const) await seed('dead_letter', badPayload, message, jobType)
  const recovered = await recoverTransientInboundReads(db as never)
  assert.deepEqual(recovered.map((row) => row.id), [recoverId])
  assert.deepEqual(await recoverTransientInboundReads(db as never), [])
  const restored = (await db.query('SELECT status,attempts,last_error,dead_lettered_at FROM jobs WHERE id=$1', [recoverId])).rows[0]
  assert.deepEqual(restored, { status: 'retrying', attempts: 6, last_error: error, dead_lettered_at: null })
  assert.equal((await db.query(`SELECT status FROM inbound_events WHERE event_id='evt-recover'`)).rows[0]?.status, 'pending')
  assert.equal((await db.query(`SELECT status FROM feishu_sync_records WHERE event_id='evt-recover'`)).rows[0]?.status, 'retrying')
  assert.equal((await db.query('SELECT count(*)::int AS count FROM audit_logs')).rows[0]?.count, 1)
  console.log('PASS: transient retries, shared cooldown, success coalescing, audited recovery and recovery idempotency; temporary tables only')
} finally {
  await db.query('ROLLBACK')
  await db.end()
}
