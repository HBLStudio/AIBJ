import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { persistJobFailure } from './job-failure.js'
import { TRANSIENT_INBOUND_COOLDOWN_SQL } from './inbound-transient-retry.js'

const connectionString = process.env.AIBJ_SYNC_ISOLATED_DB === '1' ? process.env.TEST_DATABASE_URL : undefined
for (const source of ['quote', 'new_quote']) {
test(`${source} rate cooldown is shared across both read chains, new arrivals and worker connections`, { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(new URL(connectionString!).hostname, '127.0.0.1')
  assert.match(new URL(connectionString!).pathname, /^\/aibj_ci_/)
  const db = new Client({ connectionString }), observer = new Client({ connectionString })
  await db.connect(); await observer.connect()
  const schema = `sync_rate_${randomUUID().replaceAll('-', '')}`
  await db.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await observer.end(); await db.query(`DROP SCHEMA ${schema} CASCADE`); await db.end() })
  for (const table of ['jobs', 'quotes', 'users']) await db.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`)
  await db.query(`SET search_path=${schema}`)
  await observer.query(`SET search_path=${schema}`)
  const jobId = randomUUID()
  await db.query(`INSERT INTO jobs(id,job_type,payload,status,attempts,lease_owner,leased_until)
    VALUES($1,$2,'{"recordId":"recRate"}','running',7,'rate-worker',now()+interval '1 minute')`, [jobId, `feishu.${source}.sync`])
  for (let i = 0; i < 8; i++) await db.query(`INSERT INTO jobs(job_type,payload)
    VALUES($1,$2)`, [i % 2 ? 'feishu.quote.sync' : 'feishu.new_quote.sync', { recordId: `rec-${i}` }])
  const error = Object.assign(new Error('feishu_rate_limited'), { retryAfterMs: 120000, status: 429 })
  await persistJobFailure(db as never, { id: jobId, job_type: `feishu.${source}.sync`, payload: { recordId: 'recRate' },
    attempts: 7, max_attempts: 6 }, error, 'rate-worker')
  const rows = (await db.query('SELECT status,available_at FROM jobs WHERE id<>$1', [jobId])).rows
  assert.ok(rows.every(row => row.status === 'retrying' && +row.available_at > Date.now() + 115000))
  assert.ok(new Set(rows.map(row => +row.available_at)).size > 1, 'unrelated records must be staggered')
  // A webhook created after the shared backoff was persisted cannot bypass it.
  await db.query(`INSERT INTO jobs(job_type,payload) VALUES('feishu.new_quote.sync','{"recordId":"recNew"}')`)
  const due = await observer.query(`SELECT id FROM jobs AS queued_job WHERE available_at<=now() AND ${TRANSIENT_INBOUND_COOLDOWN_SQL}`)
  assert.equal(due.rowCount, 0)
  // Simulate expiry, keeping distinct scheduled slots; no wall-clock sleeping.
  await db.query(`UPDATE jobs SET available_at=now()-interval '1 minute' WHERE last_error='feishu_rate_limited'`)
  assert.ok((await observer.query(`SELECT id FROM jobs AS queued_job WHERE available_at<=now() AND ${TRANSIENT_INBOUND_COOLDOWN_SQL}`)).rowCount! > 0)
})
}
