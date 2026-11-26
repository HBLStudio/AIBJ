import type { TestContext } from 'node:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerAdminLookupRoutes } from '../src/admin-lookup.js'
import { registerAdminRecordTimelineRoutes } from '../src/admin-record-timeline.js'
import { registerAdminExportRoutes } from '../src/admin-exports.js'
import { registerNotificationRoutes } from '../src/notifications.js'
import { registerAdminLogsRoutes } from '../src/admin-logs.js'

export const owner = 'on_e9362053db85b48d80c567124032c039'
export const other = 'on_other_admin'
export const marked = { testRecordOwnerUnionId: owner }
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const postgresOnly = { skip: !process.env.TEST_DATABASE_URL }

export async function bypassFixture(t: TestContext) {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 5000 })
  await client.connect()
  t.after(() => client.end())
  // No public schema is reachable, including when a fixture is incomplete.
  await client.query(`SET search_path TO pg_temp;
    CREATE TEMP TABLE users (id uuid PRIMARY KEY, feishu_union_id text, name text, avatar_url text,
      is_active boolean DEFAULT true, gray_enabled boolean DEFAULT false);
    CREATE TEMP TABLE auth_sessions (id text, union_id text, name text, avatar_url text, acting_as_role text, expires_at timestamptz);
    CREATE TEMP TABLE roles (id uuid, code text);
    CREATE TEMP TABLE role_assignments (user_id uuid, role_id uuid, is_active boolean DEFAULT true);
    CREATE TEMP TABLE permission_policies (role_code text, workspace text, action_key text, effect text,
      is_published boolean DEFAULT true, field_key text, work_identity text, record_status text);
    CREATE TEMP TABLE business_record_ids (module text, record_id uuid, business_id text);
    CREATE TEMP TABLE quotes (id uuid PRIMARY KEY, feishu_record_id text, status text DEFAULT 'quote_review',
      payload jsonb DEFAULT '{}', deleted_at timestamptz, updated_at timestamptz DEFAULT now(), created_at timestamptz DEFAULT now(),
      owner_id uuid, review_submitted_at timestamptz, urgent_at timestamptz, final_amount numeric, version bigint DEFAULT 1);
    CREATE TEMP TABLE production_orders (id uuid PRIMARY KEY, feishu_record_id text, payload jsonb DEFAULT '{}', deleted_at timestamptz);
    CREATE TEMP TABLE production_quotes (LIKE public.production_quotes INCLUDING DEFAULTS);
    CREATE TEMP TABLE labor_fee_confirmations (LIKE public.labor_fee_confirmations INCLUDING DEFAULTS);
    CREATE TEMP TABLE supplier_contracts (LIKE public.supplier_contracts INCLUDING DEFAULTS);
    CREATE TEMP TABLE notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipient_union_id text, notification_type text,
      title text DEFAULT '业务通知', body text DEFAULT '正文', entity_type text, entity_id uuid, action_url text, source text,
      read_at timestamptz, created_at timestamptz DEFAULT now(), actor_union_id text, delivery_channel text DEFAULT 'feishu',
      feishu_status text DEFAULT 'pending', feishu_message_id text, feishu_image_key text, dedupe_key text);
    CREATE UNIQUE INDEX ON notifications (recipient_union_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
    CREATE TEMP TABLE contract_export_records (LIKE public.contract_export_records INCLUDING DEFAULTS);
    CREATE TEMP TABLE contract_export_items (LIKE public.contract_export_items INCLUDING DEFAULTS);
    CREATE TEMP TABLE production_progress_delivery_items (LIKE public.production_progress_delivery_items INCLUDING DEFAULTS);
    CREATE TEMP TABLE file_assets (id uuid, storage_path text, content_type text, original_name text, deleted_at timestamptz);
    CREATE TEMP TABLE quote_save_records (id uuid, quote_id uuid, action text, version bigint, actor_id uuid, after_value jsonb, created_at timestamptz);
    CREATE TEMP TABLE labor_save_records (id uuid, labor_fee_confirmation_id uuid, action text, version bigint, actor_id uuid, after_value jsonb, created_at timestamptz);
    CREATE TEMP TABLE contract_save_records (id uuid, supplier_contract_id uuid, action text, version bigint, actor_id uuid, after_value jsonb, created_at timestamptz);
    CREATE TEMP TABLE quote_comments (LIKE public.quote_comments INCLUDING DEFAULTS);
    CREATE TEMP TABLE labor_comments (LIKE public.labor_comments INCLUDING DEFAULTS);
    CREATE TEMP TABLE audit_logs (LIKE public.audit_logs INCLUDING DEFAULTS);
    CREATE TEMP TABLE jobs (id uuid, job_type text, last_error text, status text, created_at timestamptz, payload jsonb);
    CREATE TEMP TABLE outbox_messages (LIKE public.outbox_messages INCLUDING DEFAULTS);
    CREATE TEMP TABLE feishu_record_links (LIKE public.feishu_record_links INCLUDING DEFAULTS);
    CREATE TEMP TABLE feishu_sync_records (LIKE public.feishu_sync_records INCLUDING DEFAULTS);`)
  for (const [index, unionId] of [owner, other].entries()) {
    await client.query('INSERT INTO users(id,feishu_union_id,name) VALUES ($1,$2,$3)', [uuid(index + 1), unionId, index ? '另一超管' : '黄彬琳'])
    await client.query("INSERT INTO auth_sessions VALUES ($1,$2,'用户',NULL,NULL,now()+interval '1 hour')", [unionId, unionId])
    await client.query('INSERT INTO role_assignments(user_id,role_id) VALUES ($1,$2)', [uuid(index + 1), uuid(3)])
  }
  await client.query("INSERT INTO roles VALUES ($1,'super_admin')", [uuid(3)])
  await client.query(`INSERT INTO permission_policies(role_code,workspace,action_key,effect)
    SELECT 'super_admin',workspace,'workspace.access','allow' FROM unnest(ARRAY['operations','quotation','labor']) workspace`)
  let pending = Promise.resolve()
  const query = (sql: string, values?: unknown[]) => {
    const operation = pending.then(() => client.query(sql, values)).catch(error => {
      t.diagnostic(`Isolated query failed: ${error instanceof Error ? error.message : String(error)}`)
      throw error
    })
    pending = operation.then(() => {}, () => {})
    return operation
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aibj-bypass-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(path.join(dir, 'archive.xlsx'), 'private-test-archive')
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'bypass_session', BUSINESS_DATA_DIR: dir })
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerAdminLookupRoutes(app, config, pool)
  await registerAdminRecordTimelineRoutes(app, config, pool)
  await registerAdminExportRoutes(app, config, pool)
  await registerNotificationRoutes(app, config, pool)
  await registerAdminLogsRoutes(app, config, pool)
  const request = (url: string, unionId = other, method: 'GET' | 'POST' = 'GET') =>
    app.inject({ url, method, cookies: { bypass_session: unionId } })
  return { client, pool, app, config, request }
}

export async function seedRecords(client: Client) {
  for (const [i, payload] of [{}, marked, {}].entries()) {
    const n = i + 10
    const recordId = `recBypass${n}`
    await client.query('INSERT INTO quotes(id,feishu_record_id,payload) VALUES($1,$2,$3)', [uuid(n), recordId, payload])
    await client.query(`INSERT INTO production_quotes(id,feishu_record_id,payload,source_base_token,source_table_id,labor_status,contract_status)
      VALUES($1,$2,$3,'isolated-base','isolated-table','老板审核','已下发')`, [uuid(n + 10), recordId, payload])
    await client.query('INSERT INTO production_orders(id,payload) VALUES($1,$2)', [uuid(n + 20), payload])
    await client.query("INSERT INTO labor_fee_confirmations(id,production_quote_id,legacy_labor_id,status) VALUES($1,$2,$3,'老板审核')", [uuid(n + 30), uuid(n + 10), recordId])
    await client.query("INSERT INTO supplier_contracts(id,production_quote_id,supplier_name,status) VALUES($1,$2,'测试供应商','已下发')", [uuid(n + 40), uuid(n + 10)])
  }
}

export async function seedExports(client: Client) {
  await client.query("INSERT INTO file_assets(id,storage_path) VALUES($1,'archive.xlsx')", [uuid(80)])
  for (const [n, contracts] of [[60, [50]], [61, [50, 51]], [62, [52]]] as const) {
    await client.query('INSERT INTO contract_export_records(id,file_name,record_count,file_asset_id,exported_at) VALUES($1,$2,$3,$4,now())',
      [uuid(n), `归档${n}.xlsx`, contracts.length, uuid(80)])
    for (const c of contracts) await client.query('INSERT INTO contract_export_items(export_id,contract_id,production_quote_id,feishu_record_id) VALUES($1,$2,$3,$4)',
      [uuid(n), uuid(c), uuid(c - 30), `recBypass${c - 40}`])
  }
}
