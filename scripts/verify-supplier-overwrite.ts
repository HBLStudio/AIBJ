import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { overwriteSupplierRoster } from '../api/src/supplier-roster-overwrite.js'
import { loadSupplierDuplicates, summarizeSupplierDuplicates } from '../api/src/supplier-roster-duplicates.js'

const client = new Client({ connectionString: process.env.DATABASE_URL, application_name: 'supplier-overwrite-temp-probe' })
await client.connect()
try {
  await client.query('SET search_path TO pg_temp, public')
  await client.query(`CREATE TEMP TABLE users (id uuid DEFAULT gen_random_uuid(), feishu_union_id text, name text, is_active boolean);
    CREATE TEMP TABLE reference_records (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), category text, business_id text, source_version int DEFAULT 1,
      payload jsonb, deleted_at timestamptz, sync_status text DEFAULT 'synced', last_sync_error text, updated_at timestamptz, updated_by_union_id text, created_at timestamptz DEFAULT now());
    CREATE TEMP TABLE system_settings (key text, value jsonb);
    CREATE TEMP TABLE data_table_grants (union_id text, category text, permission text);
    CREATE TEMP TABLE audit_logs (action text, entity_type text, entity_id uuid NOT NULL, before_value jsonb, after_value jsonb, source text);
    CREATE TEMP TABLE outbox_messages (id uuid DEFAULT gen_random_uuid(), topic text, aggregate_type text, aggregate_id uuid, payload jsonb, idempotency_key text);
    CREATE TEMP TABLE jobs (job_type text, payload jsonb, idempotency_key text, available_at timestamptz);
    CREATE UNIQUE INDEX ON jobs (idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TEMP TABLE notifications (id uuid DEFAULT gen_random_uuid(), recipient_union_id text, notification_type text, title text, body text,
      entity_type text, entity_id uuid, action_url text, source text, delivery_channel text, feishu_status text, dedupe_key text, actor_union_id text);
    CREATE UNIQUE INDEX ON notifications (recipient_union_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
    CREATE TEMP TABLE production_orders (payload jsonb, deleted_at timestamptz);
    CREATE TEMP TABLE production_quotes (id uuid, purchaser_union_id text, supplier_name text, deleted_at timestamptz);
    CREATE TEMP TABLE supplier_contracts (payload jsonb, version int, supplier_name text, deleted_at timestamptz);
    CREATE TEMP TABLE labor_fee_confirmations (production_quote_id uuid, snapshot jsonb, deleted_at timestamptz);`)
  await client.query(`INSERT INTO users (feishu_union_id, name, is_active) VALUES ('on_a', '甲', true), ('on_b', '乙', true), ('on_editor', '编辑甲', true), ('on_reader', '只读乙', true), ('on_left', '离职丙', false);
    INSERT INTO data_table_grants VALUES ('on_editor', '供应商花名册', 'edit'), ('on_reader', '供应商花名册', 'read'), ('on_left', '供应商花名册', 'edit');
    INSERT INTO system_settings VALUES ('supplier_roster_sync_pause', '{"paused":true}');
    INSERT INTO reference_records (category, business_id, payload) VALUES
      ('供应商花名册','1','{"fields":{"供应商名称":"同名","采购员":"on_a","货期":25,"序号":"1"}}'),
      ('供应商花名册','2','{"fields":{"供应商名称":"移除","采购员":"on_b"}}');`)
  let fail = false
  const query = async (sql: string, params?: unknown[]) => {
    if (sql.includes('pg_get_functiondef')) return { rows: [{ installed: true }] }
    if (fail && sql.includes('INSERT INTO notifications')) throw new Error('synthetic_notification_failure')
    return client.query(sql, params)
  }
  const pool = { query, connect: async () => ({ query, release() {} }) }
  const rows = [{ rowNumber: 2, supplierName: '同名', purchaser: '甲' }, { rowNumber: 3, supplierName: '同名', purchaser: '乙' }, { rowNumber: 4, supplierName: '同名', purchaser: '甲' }]
  let backedUp = 0
  const options = { sourceFile: 'source.xlsx', sourceSha256: 'fixture', saveBackup: async (snapshot: unknown) => { assert.ok(snapshot); backedUp++ } }
  const result = await overwriteSupplierRoster(pool as never, rows, options)
  assert.deepEqual(result, { count: 3, names: 1, inserted: 2, updated: 1, unchanged: 0, deleted: 1 })
  assert.equal(backedUp, 1)
  assert.equal((await client.query("SELECT payload #>> '{fields,货期}' AS days FROM reference_records WHERE business_id='1'")).rows[0].days, '25')
  assert.equal((await loadSupplierDuplicates(pool as never))[0]?.purchasers.length, 2)
  const again = await overwriteSupplierRoster(pool as never, rows, options)
  assert.equal(again.inserted + again.updated + again.deleted, 0)
  assert.equal(again.unchanged, 3)
  const config = { WEB_BASE_URL: 'https://example.test' }
  const notice = await summarizeSupplierDuplicates(pool as never, config, { summaryDate: '2026-11-03' })
  assert.equal(notice.notificationIds.length, 1)
  assert.equal((await client.query('SELECT recipient_union_id FROM notifications')).rows[0].recipient_union_id, 'on_editor')
  assert.equal((await summarizeSupplierDuplicates(pool as never, config, { summaryDate: '2026-11-03' })).notificationIds.length, 0)
  fail = true
  await assert.rejects(() => summarizeSupplierDuplicates(pool as never, config, { summaryDate: '2026-11-04' }), /synthetic/)
  assert.equal((await client.query('SELECT COUNT(*)::int AS n FROM notifications')).rows[0].n, 1)
  await assert.rejects(() => overwriteSupplierRoster(pool as never, rows, { ...options, saveBackup: async () => { throw new Error('backup_failed') } }), /backup_failed/)
  await client.query("UPDATE reference_records SET payload = jsonb_set(payload, '{fields,采购员}', '\"on_a\"') WHERE deleted_at IS NULL")
  assert.equal((await loadSupplierDuplicates(pool as never)).length, 0)
  await client.query("UPDATE system_settings SET value = '{\"paused\":false}'")
  await assert.rejects(() => overwriteSupplierRoster(pool as never, rows, options), /requires_sync_paused/)
  console.log(JSON.stringify({ ok: true, checks: 'exact row multiplicity, preserve IDs and lead time, soft delete, backup, idempotence, conflict grouping, editors only, daily dedupe, rollback, pause guard', scope: 'pg_temp; no real business writes or Feishu sends' }))
} finally { await client.end() }
