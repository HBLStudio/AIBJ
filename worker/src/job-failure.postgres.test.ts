import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { persistJobFailure } from './job-failure.js'

const connectionString = process.env.AIBJ_SYNC_ISOLATED_DB === '1' ? process.env.TEST_DATABASE_URL : undefined

test('notification SQL failure cannot roll back retry or dead-letter state on real PostgreSQL', { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  const url = new URL(connectionString!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /^\/aibj_ci_/)
  const db = new Client({ connectionString })
  await db.connect()
  const schema = `sync_failure_${randomUUID().replaceAll('-', '')}`
  await db.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await db.query('ROLLBACK'); await db.query(`DROP SCHEMA ${schema} CASCADE`); await db.end() })
  // Copy migrated definitions. No guessed columns or production-schema writes.
  for (const table of ['jobs', 'outbox_messages', 'inbound_events', 'notifications', 'quotes', 'users', 'alert_aggregates', 'roles', 'role_assignments']) {
    await db.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  await db.query(`SET search_path = ${schema}`)
  await db.query(`CREATE FUNCTION fail_notification() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected_notification_failure'; END $$;
    CREATE TRIGGER injected_notification_failure BEFORE INSERT ON notifications
    FOR EACH ROW EXECUTE FUNCTION fail_notification()`)
  for (const attempts of [1, 6]) {
    await t.test(`attempt ${attempts}: failure, outbox and inbound state commit despite a swallowed SQL error`, async () => {
      const jobId = randomUUID(), outboxId = randomUUID(), quoteId = randomUUID(), ownerId = randomUUID()
      await db.query(`INSERT INTO users(id,feishu_union_id,name) VALUES($1,$2,'隔离测试')`, [ownerId, `synthetic-${ownerId}`])
      await db.query(`INSERT INTO quotes(id,owner_id,status,payload) VALUES($1,$2,'business_confirmation','{"fields":{}}')`, [quoteId, ownerId])
      await db.query(`INSERT INTO outbox_messages(id,topic,aggregate_type,aggregate_id,payload) VALUES($1,'feishu.quote.product.update','quote',$2,'{}')`, [outboxId, quoteId])
      await db.query(`INSERT INTO inbound_events(event_id,event_type,table_id,record_id,payload) VALUES($1,'changed','synthetic-table',$1,'{}')`, [jobId])
      const payload = { quoteId, outboxId, eventId: jobId, tableId: 'synthetic-table', recordId: jobId }
      await db.query(`INSERT INTO jobs(id,job_type,payload,status,attempts,lease_owner,leased_until)
        VALUES($1,'feishu.quote.product.update',$2,'running',$3,'isolated-worker',now()+interval '1 minute')`, [jobId, payload, attempts])
      const result = await persistJobFailure(db as never, {
        id: jobId, job_type: 'feishu.quote.product.update', payload, attempts, max_attempts: 6,
      }, new Error('synthetic_external_failure'), 'isolated-worker')
      assert.equal(result.updated, true)
      const state = (await db.query('SELECT status,last_error,lease_owner,available_at>now() AS deferred FROM jobs WHERE id=$1', [jobId])).rows[0]
      assert.equal(state.status, attempts === 6 ? 'dead_letter' : 'retrying')
      assert.equal(state.last_error, 'synthetic_external_failure')
      assert.equal(state.lease_owner, null)
      assert.equal(state.deferred, attempts !== 6)
      assert.equal((await db.query('SELECT status FROM outbox_messages WHERE id=$1', [outboxId])).rows[0].status, state.status)
      const inbound = (await db.query('SELECT status,attempts FROM inbound_events WHERE event_id=$1', [jobId])).rows[0]
      assert.equal(inbound.attempts, 1)
      assert.equal(inbound.status, attempts === 6 ? 'failed' : 'pending')
      assert.equal((await db.query('SELECT count(*)::int AS n FROM notifications')).rows[0].n, 0)
      assert.equal((await db.query('SELECT 1 AS healthy')).rows[0].healthy, 1)
    })
  }
})
