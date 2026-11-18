import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Client, Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from '../src/app.js'

export async function createQuoteUrgentFixture(t: TestContext, connectionString: string) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  const target = new URL(connectionString)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && /test/i.test(target.pathname))
  const schema = `quote_urgent_${randomUUID().replaceAll('-', '')}`
  const admin = new Client({ connectionString })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  const db = new Pool({ connectionString, max: 8, application_name: schema, options: `-c search_path=${schema} -c statement_timeout=10000` })
  t.after(async () => {
    await db.end()
    await admin.query(`DROP SCHEMA ${schema} CASCADE`)
    await admin.end()
  })
  await db.query(`
    CREATE TABLE quotes (
      id uuid PRIMARY KEY, owner_id uuid, feishu_record_id text, status text, payload jsonb,
      version int DEFAULT 1, urgent_at timestamptz, updated_at timestamptz DEFAULT now(),
      created_at timestamptz DEFAULT now(), deleted_at timestamptz, review_submitted_at timestamptz,
      final_amount numeric, sync_status text
    );
    CREATE TABLE business_record_ids (module text, record_id uuid, business_id text);
    CREATE TABLE users (id uuid, feishu_union_id text, name text, avatar_url text, is_active bool DEFAULT true);
    CREATE TABLE roles (id uuid, code text);
    CREATE TABLE role_assignments (user_id uuid, role_id uuid, is_active bool DEFAULT true);
    CREATE TABLE system_settings (key text PRIMARY KEY, value jsonb);
    CREATE TABLE quote_urgent_daily_usage (
      actor_union_id text, used_on date, used_count int, updated_at timestamptz,
      PRIMARY KEY(actor_union_id, used_on)
    );
    CREATE TABLE audit_logs (
      id uuid DEFAULT gen_random_uuid(), actor_id uuid, acting_as_role text, action text,
      entity_type text, entity_id uuid, before_value jsonb, after_value jsonb, source text,
      created_at timestamptz DEFAULT now()
    );
    CREATE TABLE quote_detail_sets (quote_id uuid, rows jsonb, version int);
    CREATE TABLE quote_quoter_access (
      quote_id uuid, quoter_union_id text, can_write bool, is_original bool, updated_at timestamptz,
      UNIQUE(quote_id, quoter_union_id)
    );
    CREATE TABLE quote_comments (
      id uuid, quote_id uuid, author_union_id text, author_name text, body text, approval_action text
    );
    CREATE TABLE quote_save_records (
      id uuid, quote_id uuid, actor_id uuid, action text, version int, before_value jsonb, after_value jsonb
    );
    CREATE TABLE notifications (
      id uuid DEFAULT gen_random_uuid(), recipient_union_id text, notification_type text, title text,
      body text, entity_type text, entity_id uuid, action_url text, source text, delivery_channel text,
      feishu_status text, dedupe_key text, read_at timestamptz, feishu_message_id text, actor_union_id text
    );
    CREATE UNIQUE INDEX notifications_key ON notifications(recipient_union_id,dedupe_key) WHERE dedupe_key IS NOT NULL;
    CREATE TABLE outbox_messages (
      id uuid DEFAULT gen_random_uuid(), topic text, aggregate_type text, aggregate_id uuid,
      payload jsonb, idempotency_key text
    );
    CREATE UNIQUE INDEX outbox_key ON outbox_messages(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE jobs (job_type text, payload jsonb, idempotency_key text, available_at timestamptz);
    CREATE UNIQUE INDEX jobs_key ON jobs(idempotency_key) WHERE idempotency_key IS NOT NULL;
  `)
  const userId = randomUUID()
  const roleId = randomUUID()
  await db.query("INSERT INTO users (id, feishu_union_id, name) VALUES ($1, 'on_quoter', '报价员')", [userId])
  await db.query("INSERT INTO roles VALUES ($1, 'quoter')", [roleId])
  await db.query('INSERT INTO role_assignments (user_id, role_id) VALUES ($1, $2)', [userId, roleId])
  await db.query("INSERT INTO system_settings VALUES ('sales_quote_urgent_daily_limit', '2')")
  let allowed = true
  let actor = 'on_sales'
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: actor, user_id: userId, name: '测试业务员', acting_as_role: null, avatar_url: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: allowed ? [{ code: 'super_admin' }] : [] }
      if (sql.includes('FROM permission_policies')) return { rows: allowed ? [{ '?column?': 1 }] : [] }
      return db.query(sql, values)
    },
    connect: async () => {
      const client = await db.connect()
      return {
        query: (sql: string, values?: unknown[]) => /FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)
          ? pool.query(sql, values) : client.query(sql, values),
        release: () => client.release(),
      }
    },
  } as unknown as Pool
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8790', AUTH_SESSION_COOKIE: 'test_session',
  }), pool)
  t.after(() => app.close())
  async function quote(status = 'quote_review') {
    const id = randomUUID()
    await db.query('INSERT INTO quotes (id, owner_id, status, payload) VALUES ($1, $2, $3, $4)', [
      id, userId, status, { fields: { 业务员: [{ id: 'on_sales', id_type: 'union_id' }], 报价员: [{ id: 'on_quoter', id_type: 'union_id' }] } },
    ])
    return id
  }
  const act = (id: string, body: Record<string, unknown> = { action: 'urgent' }) => app.inject({
    method: 'POST', url: `/api/quotes/${id}/actions`, headers: { cookie: 'test_session=urgent-test' }, payload: body,
  })
  const used = async () => Number((await db.query('SELECT COALESCE(SUM(used_count),0) AS used FROM quote_urgent_daily_usage')).rows[0].used)
  const count = async (table: 'audit_logs' | 'notifications' | 'jobs') => Number((await db.query(`SELECT count(*) FROM ${table}`)).rows[0].count)
  const reset = async () => db.query('TRUNCATE quotes, quote_urgent_daily_usage, audit_logs, notifications, outbox_messages, jobs, quote_save_records, quote_comments, quote_quoter_access')
  async function waitForRowLock() {
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      const result = await db.query("SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [schema])
      if (result.rowCount) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('The urgent request did not wait for the locked quote')
  }
  return { db, app, quote, act, used, count, reset, waitForRowLock, setAllowed: (value: boolean) => { allowed = value }, setActor: (value: string) => { actor = value } }
}
