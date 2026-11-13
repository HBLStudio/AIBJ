import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Client, Pool } from 'pg'
import { enqueueIncreaseLaborNewQuoteAfterProductionSync } from './labor-increase.js'
import { persistJobFailure } from '../../worker/src/job-failure.js'

test('increase follow-up and real worker failure finish without reversing job and message locks', {
  skip: !process.env.TEST_DATABASE_URL, timeout: 15_000,
}, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(url.pathname))
  const schema = 'increase_failure_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  url.searchParams.set('options', '-c search_path=' + schema)
  const db = new Pool({ connectionString: url.href, max: 5 })
  t.after(() => db.end())
  await db.query(`CREATE TABLE production_orders(id uuid PRIMARY KEY,create_method text,feishu_record_id text,payload jsonb,deleted_at timestamptz);
    CREATE TABLE production_quotes(id uuid PRIMARY KEY,production_order_id uuid,production_record_id text,feishu_record_id text,
      source_production_quote_id uuid,payload jsonb,deleted_at timestamptz);
    CREATE TABLE labor_fee_confirmations(id uuid PRIMARY KEY,production_quote_id uuid,deleted_at timestamptz);
    CREATE TABLE outbox_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),topic text,aggregate_type text,aggregate_id uuid,
      payload jsonb,idempotency_key text,status text DEFAULT 'pending',last_error text,processed_at timestamptz);
    CREATE UNIQUE INDEX outbox_key ON outbox_messages(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),job_type text,payload jsonb,idempotency_key text,
      available_at timestamptz,status text DEFAULT 'pending',attempts integer DEFAULT 1,max_attempts integer DEFAULT 5,
      leased_until timestamptz,lease_owner text,last_error text,dead_lettered_at timestamptz);
    CREATE UNIQUE INDEX jobs_key ON jobs(idempotency_key) WHERE idempotency_key IS NOT NULL;`)
  const orderId = randomUUID(), quoteId = randomUUID(), laborId = randomUUID()
  await db.query("INSERT INTO production_orders VALUES($1,'price_increase','rec-production','{}',NULL)", [orderId])
  await db.query(`INSERT INTO production_quotes VALUES($1,$2,NULL,NULL,$3,'{"source":{"increase_sync_target":"feishu"}}',NULL)`,
    [quoteId, orderId, randomUUID()])
  await db.query('INSERT INTO labor_fee_confirmations VALUES($1,$2,NULL)', [laborId, quoteId])
  await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, orderId, 'rec-production')
  await db.query("UPDATE jobs SET status='running',lease_owner='synthetic-worker',leased_until=now()+interval '5 minutes'")
  const job = (await db.query('SELECT * FROM jobs')).rows[0]
  let jobLocked!: () => void
  const hasJobLock = new Promise<void>(resolve => { jobLocked = resolve })
  let allowFailureToFinish!: () => void
  const resumeFailure = new Promise<void>(resolve => { allowFailureToFinish = resolve })
  const failureClient = await db.connect()
  const failure = persistJobFailure({
    async query(sql: string, params?: unknown[]) {
      const result = await failureClient.query(sql, params)
      if (/^\s*UPDATE jobs/.test(sql)) {
        jobLocked()
        await resumeFailure
      }
      return result
    },
  } as Pick<typeof failureClient, 'query'>, job, new Error('synthetic_external_failure'), 'synthetic-worker')
    .then(value => ({ value }), (error: unknown) => ({ error }))
  await hasJobLock
  const followupPool = {
    async connect() {
      const client = await db.connect()
      return {
        async query(sql: string, params?: unknown[]) {
          // With the corrected lock order, let the worker finish before this job lock waits.
          if (sql.includes('FROM jobs') && sql.includes('FOR UPDATE')) allowFailureToFinish()
          const result = await client.query(sql, params)
          // On the old path this message lock is held first, reproducing the real deadlock.
          if (sql.includes('FROM outbox_messages') && sql.includes('FOR UPDATE')) allowFailureToFinish()
          return result
        },
        release: () => client.release(),
      }
    },
  } as unknown as Pool
  try {
    const followup = enqueueIncreaseLaborNewQuoteAfterProductionSync(followupPool, orderId, 'rec-production')
      .then(() => ({ succeeded: true }), (error: unknown) => ({ error }))
    const [failureResult, followupResult] = await Promise.all([failure, followup])
    assert.ok('value' in failureResult, `worker failure must commit: ${'error' in failureResult ? String(failureResult.error) : ''}`)
    assert.deepEqual(followupResult, { succeeded: true })
    assert.equal(failureResult.value.updated, true)
    assert.equal(failureResult.value.outboxUpdated, true)
    const tasks = (await db.query('SELECT * FROM jobs')).rows
    const messages = (await db.query('SELECT * FROM outbox_messages')).rows
    assert.equal(tasks.length, 1)
    assert.equal(messages.length, 1)
    assert.equal(tasks[0].status, 'retrying')
    assert.equal(tasks[0].lease_owner, null)
    assert.equal(messages[0].status, 'retrying')
    assert.equal(tasks[0].payload.outboxId, messages[0].id)
  } finally {
    allowFailureToFinish()
    await failure
    failureClient.release()
  }
})
