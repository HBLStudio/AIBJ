import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { completeSiblingInboundSyncJobs } from '../worker/src/inbound-sync-coalesce.js'
import { deferSiblingInboundReads, TRANSIENT_INBOUND_COOLDOWN_SQL } from '../worker/src/inbound-transient-retry.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const db = new Client({ connectionString: process.env.DATABASE_URL })
await db.connect()
const failures: string[] = []
let checks = 0
try {
  // Never resolve business tables, even when called helpers start a transaction.
  await db.query('SET search_path = pg_temp, pg_catalog')
  await db.query('SET statement_timeout = 8000')
  await db.query(`CREATE TEMP TABLE jobs (
    id uuid PRIMARY KEY, job_type text, payload jsonb, status text, attempts integer DEFAULT 0,
    available_at timestamptz DEFAULT now() - interval '1 minute',
    created_at timestamptz DEFAULT now() - interval '2 minutes', completed_at timestamptz,
    leased_until timestamptz, lease_owner text, last_error text
  )`)
  await db.query(`CREATE TEMP TABLE inbound_events (
    event_id text, record_id text, status text, attempts integer DEFAULT 0, processed_at timestamptz
  )`)
  await db.query('BEGIN')
  function check(ok: boolean, message: string) {
    checks += 1
    if (!ok) failures.push(message)
  }
  async function canLease(id: string) {
    const result = await db.query(`SELECT id FROM jobs AS queued_job
      WHERE id=$1 AND status IN ('pending','retrying') AND available_at<=now()
        AND ${TRANSIENT_INBOUND_COOLDOWN_SQL}`, [id])
    return result.rowCount === 1
  }
  for (const jobType of ['feishu.quote.sync', 'feishu.new_quote.sync']) {
    for (const status of ['pending', 'retrying']) {
      for (const error of ['Data not ready, please try again later', 'external_request_timeout']) {
        const recordId = randomUUID()
        const label = `${jobType}/${status}/${error}`
        const pausedId = randomUUID()
        const ordinaryId = randomUUID()
        const peerId = randomUUID()
        const pausedPayload = {
          recordId, tableId: 'tbl-paused-test', eventId: pausedId, action: 'changed',
          reason: 'supplier_roster_changed',
          _aibjSupplierRosterPause: { availableAt: '2026-10-29T06:00:00Z' },
        }
        const payload = { recordId, tableId: 'tbl-paused-test', action: 'changed' }
        await db.query(`INSERT INTO jobs(id,job_type,payload,status,available_at,last_error,attempts)
          VALUES ($1,$2,$3,$4,'infinity',$5,12)`,
        [pausedId, jobType, JSON.stringify(pausedPayload), status, error])
        for (const id of [ordinaryId, peerId]) {
          await db.query(`INSERT INTO jobs(id,job_type,payload,status) VALUES ($1,$2,$3,'pending')`,
            [id, jobType, JSON.stringify({ ...payload, eventId: id })])
        }
        await db.query(`INSERT INTO inbound_events(event_id,record_id,status) VALUES ($1,$2,'pending')`, [pausedId, recordId])
        const before = (await db.query('SELECT * FROM jobs WHERE id=$1', [pausedId])).rows[0]
        check(await canLease(ordinaryId), `${label}: paused sibling must not block normal reads`)
        check(!await canLease(pausedId), `${label}: paused job must not become executable`)
        await deferSiblingInboundReads(db, { id: ordinaryId, job_type: jobType, payload }, 60_000, error)
        const after = (await db.query('SELECT * FROM jobs WHERE id=$1', [pausedId])).rows[0]
        check(JSON.stringify(after) === JSON.stringify(before), `${label}: deferral must preserve paused status, error, attempts, payload and time`)
        check((await db.query('SELECT available_at>now() AS delayed FROM jobs WHERE id=$1', [peerId])).rows[0]?.delayed === true,
          `${label}: ordinary sibling still receives finite retry delay`)
        const completed = await completeSiblingInboundSyncJobs(db as never, {
          jobId: ordinaryId, jobType, recordId, createdBefore: new Date(),
        })
        check(!completed.some((job) => job.id === pausedId), `${label}: success must not complete paused siblings`)
        check(completed.some((job) => job.id === peerId), `${label}: success still coalesces ordinary transient retries`)
        check((await db.query('SELECT status FROM inbound_events WHERE event_id=$1', [pausedId])).rows[0]?.status === 'pending',
          `${label}: paused inbound event must remain pending`)
        const final = (await db.query('SELECT * FROM jobs WHERE id=$1', [pausedId])).rows[0]
        check(JSON.stringify(final) === JSON.stringify(before), `${label}: success must preserve the complete paused job`)
      }
    }
  }
  assert.deepEqual(failures, [], `${checks} checks; paused-job isolation failures`)
  console.log(`PASS: ${checks} paused-job isolation checks; temporary tables only`)
} finally {
  await db.query('ROLLBACK')
  await db.end()
}
