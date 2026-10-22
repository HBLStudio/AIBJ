import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { enqueueSupplierRosterQuoteRefresh } from '../api/src/supplier-roster-refresh.js'
import { completeSiblingInboundSyncJobs } from '../worker/src/inbound-sync-coalesce.js'

// Transaction-local temporary tables exercise the real SQL without touching live queues.
const db = new Client({ connectionString: process.env.DATABASE_URL })
try {
  await db.connect()
  await db.query('BEGIN')
  await db.query(`CREATE TEMP TABLE production_quotes(source_base_token text,source_table_id text,
    feishu_record_id text,supplier_name text,deleted_at timestamptz) ON COMMIT DROP`)
  await db.query(`CREATE TEMP TABLE jobs(id uuid DEFAULT gen_random_uuid(),job_type text,payload jsonb,
    idempotency_key text,status text DEFAULT 'pending',available_at timestamptz,created_at timestamptz DEFAULT now(),
    completed_at timestamptz,leased_until timestamptz,lease_owner text,last_error text) ON COMMIT DROP`)
  await db.query('CREATE UNIQUE INDEX ON jobs(idempotency_key) WHERE idempotency_key IS NOT NULL')
  await db.query(`INSERT INTO production_quotes VALUES
    ('base','table','old','旧名',NULL),('base','table','new','新名',NULL),
    ('base','table','deleted','旧名',now()),('local','production_orders',NULL,'旧名',NULL),
    ('other','table','other-base','旧名',NULL),('base','table','unrelated','别家',NULL)`)
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'base', FEISHU_NEW_QUOTE_TABLE_ID: 'table' })
  const input = { recordId: 'supplier', revision: 5, supplierNames: ['旧名', '新名'] }
  await enqueueSupplierRosterQuoteRefresh(db, config, input)
  await enqueueSupplierRosterQuoteRefresh(db, config, input)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM jobs')).rows[0].n, 4)
  assert.deepEqual((await db.query("SELECT DISTINCT payload->>'recordId' AS id FROM jobs ORDER BY id")).rows.map((r) => r.id), ['new', 'old'])
  assert.equal((await completeSiblingInboundSyncJobs(db, { jobId: '00000000-0000-0000-0000-000000000000',
    jobType: 'feishu.new_quote.sync', recordId: 'old', createdBefore: new Date() })).length, 0)
  await db.query("UPDATE jobs SET available_at=now()-interval '1 second' WHERE idempotency_key LIKE '%:120000:%'")
  assert.equal((await completeSiblingInboundSyncJobs(db, { jobId: '00000000-0000-0000-0000-000000000000',
    jobType: 'feishu.new_quote.sync', recordId: 'old', createdBefore: new Date() })).length, 1)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM jobs WHERE status='pending' AND payload->>'recordId'='old'")).rows[0].n, 1)
  console.info('PASS: old/new supplier names, source scope, deletion filter, event idempotence, delayed refresh survives coalescing')
} finally {
  await db.query('ROLLBACK').catch(() => undefined)
  await db.end()
}
