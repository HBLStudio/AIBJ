import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { registerProductionOrderCommentRoutes } from './production-order-comments.js'

const connectionString = process.env.TEST_DATABASE_URL
const methods = ['create', 'type', 'edit', 'withdraw'] as const
type Method = typeof methods[number]

test('production comment mutations use ordinary job scope independently of scoped reading in PostgreSQL', { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(connectionString!).hostname))
  const db = new Client({ connectionString, statement_timeout: 10_000 })
  await db.connect()
  t.after(() => db.end())
  await db.query(`
    SET search_path TO pg_temp;
    CREATE TEMP TABLE users (id uuid PRIMARY KEY, feishu_union_id text, name text, avatar_url text, is_active boolean);
    CREATE TEMP TABLE roles (id uuid PRIMARY KEY, code text);
    CREATE TEMP TABLE role_assignments (user_id uuid, role_id uuid, is_active boolean);
    CREATE TEMP TABLE personnel_workspace_scopes (user_id uuid, role_code text, workspace text);
    CREATE TEMP TABLE permission_policies (workspace text, role_code text, action_key text, effect text,
      is_published boolean, field_key text, work_identity text, record_status text);
    CREATE TEMP TABLE production_orders (id uuid PRIMARY KEY, feishu_record_id text, salesperson_union_id text,
      handler_union_id text, workflow_status text, create_method text, payload jsonb, deleted_at timestamptz);
    CREATE TEMP TABLE production_order_comments (id uuid PRIMARY KEY, production_order_id uuid, author_union_id text,
      author_name text, body text, comment_type text DEFAULT 'general', source_key text, approval_action text,
      created_at timestamptz DEFAULT now(), withdrawn_at timestamptz, edited_at timestamptz);
    CREATE TEMP TABLE file_assets (id uuid PRIMARY KEY, original_name text, content_type text,
      created_at timestamptz DEFAULT now(), deleted_at timestamptz);
    CREATE TEMP TABLE production_order_comment_attachments (comment_id uuid, asset_id uuid);
    CREATE TEMP TABLE production_order_comment_mentions (comment_id uuid, mentioned_union_id text, mentioned_name text,
      created_at timestamptz DEFAULT now());
    CREATE TEMP TABLE notifications (id uuid DEFAULT gen_random_uuid(), recipient_union_id text, notification_type text,
      title text, body text, entity_type text, entity_id uuid, action_url text, source text, delivery_channel text,
      feishu_status text, feishu_message_id text, dedupe_key text, actor_union_id text, read_at timestamptz);
    CREATE UNIQUE INDEX ON notifications (recipient_union_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
    CREATE TEMP TABLE outbox_messages (id uuid DEFAULT gen_random_uuid(), topic text, aggregate_type text,
      aggregate_id uuid, payload jsonb, idempotency_key text);
    CREATE UNIQUE INDEX ON outbox_messages (idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TEMP TABLE jobs (job_type text, payload jsonb, idempotency_key text, available_at timestamptz);
    CREATE UNIQUE INDEX ON jobs (idempotency_key) WHERE idempotency_key IS NOT NULL;
  `)
  const actor = crypto.randomUUID(), orderId = crypto.randomUUID(), commentId = crypto.randomUUID()
  await db.query("INSERT INTO users VALUES ($1, 'actor', '当前人员', NULL, true)", [actor])
  const roleIds = new Map<string, string>()
  for (const code of ['sales', 'order_follower', 'design_dev', 'quoter', 'super_admin', 'production_reader', 'workspace_reader', 'workspace_editor']) {
    const roleId = crypto.randomUUID()
    roleIds.set(code, roleId)
    await db.query('INSERT INTO roles VALUES ($1, $2)', [roleId, code])
    await db.query("INSERT INTO permission_policies VALUES ('production', $1, 'workspace.access', 'allow', true, NULL, NULL, NULL)", [code])
  }
  const query = (sql: string, params?: unknown[]) => sql.includes('FROM auth_sessions')
    ? Promise.resolve({ rows: [{ union_id: 'actor', user_id: actor, name: '当前人员', gray_enabled: true }] })
    : db.query(sql, params)
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  t.after(() => app.close())
  await registerProductionOrderCommentRoutes(app, loadConfig({ NODE_ENV: 'test', PRODUCTION_WORKSPACE_TEST_ONLY: 'false' }), pool)
  const headers = { cookie: 'aibj_session=test' }
  const url = `/api/production-workspace/${orderId}/comments`
  async function reset(assigned: string[], options: {
    sales?: string; handler?: string | null; status?: string; payload?: Record<string, unknown>;
    author?: string; source?: string; approval?: string;
  } = {}) {
    await db.query('TRUNCATE role_assignments, personnel_workspace_scopes, production_orders, production_order_comments, production_order_comment_mentions, production_order_comment_attachments, notifications, outbox_messages, jobs')
    for (const role of assigned) {
      await db.query('INSERT INTO role_assignments VALUES ($1, $2, true)', [actor, roleIds.get(role)])
      if (role.startsWith('workspace_')) await db.query("INSERT INTO personnel_workspace_scopes VALUES ($1, $2, 'production')", [actor, role])
    }
    await db.query("INSERT INTO production_orders VALUES ($1, NULL, $2, $3, $4, 'manual', $5, NULL)", [
      orderId, options.sales ?? 'other-sales', options.handler === undefined ? 'other-follow' : options.handler,
      options.status ?? '待提交CAD', options.payload ?? {},
    ])
    await db.query('INSERT INTO production_order_comments (id, production_order_id, author_union_id, author_name, body, source_key, approval_action) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [commentId, orderId, options.author ?? 'actor', '原作者', '原评论', options.source ?? null, options.approval ?? null])
  }
  const read = () => app.inject({ method: 'GET', url, headers })
  const mutate = (method: Method) => {
    if (method === 'type') return app.inject({ method: 'PATCH', url: `${url}/${commentId}`, headers, payload: { commentType: 'private' } })
    if (method === 'withdraw') return app.inject({ method: 'POST', url: `${url}/${commentId}/withdraw`, headers })
    return app.inject({ method: method === 'create' ? 'POST' : 'PUT', url: method === 'create' ? url : `${url}/${commentId}`,
      headers: { ...headers, 'content-type': 'multipart/form-data; boundary=production-comment-scope' },
      payload: '--production-comment-scope\r\nContent-Disposition: form-data; name="body"\r\n\r\n新增或编辑的评论\r\n--production-comment-scope--\r\n' })
  }
  const snapshot = async () => ({
    comments: (await db.query('SELECT * FROM production_order_comments ORDER BY id')).rows,
    mentions: (await db.query('SELECT * FROM production_order_comment_mentions')).rows,
    attachments: (await db.query('SELECT * FROM production_order_comment_attachments')).rows,
    notifications: (await db.query('SELECT * FROM notifications')).rows,
    outbox: (await db.query('SELECT * FROM outbox_messages')).rows,
    jobs: (await db.query('SELECT * FROM jobs')).rows,
  })
  for (const roles of [['sales'], ['sales', 'workspace_reader'], ['sales', 'workspace_editor'], ['order_follower', 'workspace_reader'], ['quoter', 'workspace_reader'], ['design_dev', 'workspace_editor']]) {
    await t.test(`${roles.join('+')} cannot mutate a historical own comment or notify on another order`, async t => {
      for (const method of methods) await t.test(method, async () => {
        await reset(roles)
        assert.equal((await read()).statusCode, roles.length > 1 ? 200 : 404)
        const before = await snapshot()
        const response = await mutate(method)
        assert.equal(response.statusCode, 404, response.body)
        assert.deepEqual(await snapshot(), before)
      })
    })
  }
  for (const role of ['workspace_reader', 'workspace_editor']) {
    await t.test(`pure ${role} reads but never creates or changes comments, even when named as both owners`, async () => {
      await reset([role], { sales: 'actor', handler: 'actor' })
      assert.equal((await read()).statusCode, 200)
      const before = await snapshot()
      for (const method of methods) assert.equal((await mutate(method)).statusCode, 403, method)
      assert.deepEqual(await snapshot(), before)
    })
  }
  for (const scoped of ['workspace_reader', 'workspace_editor']) {
    await t.test(`assigned follower with ${scoped} remains blocked before assignment submission`, async () => {
      await reset(['order_follower', scoped], { handler: 'actor', status: '待指派跟单员' })
      assert.equal((await read()).statusCode, 200)
      const before = await snapshot()
      for (const method of methods) assert.equal((await mutate(method)).statusCode, 404, method)
      assert.deepEqual(await snapshot(), before)
    })
  }
  const allowedCases: Array<[string[], NonNullable<Parameters<typeof reset>[1]>]> = [
    [['sales', 'workspace_reader'], { sales: 'actor', status: '待指派跟单员' }],
    [['order_follower', 'workspace_editor'], { handler: 'actor' }],
    [['order_follower', 'workspace_reader'], { handler: null, payload: { handlerId: 'actor' } }],
    [['sales', 'order_follower', 'workspace_reader'], { sales: 'actor', handler: 'actor', status: '待指派跟单员' }],
    [['super_admin', 'workspace_reader'], {}],
  ]
  for (const [roles, options] of allowedCases) {
    await t.test(`${roles.join('+')} retains its ordinary comment scope and author controls`, async () => {
      await reset([...roles], options)
      for (const method of methods) {
        const response = await mutate(method)
        assert.equal(response.statusCode, 200, method + response.body)
      }
      const comments = (await db.query('SELECT * FROM production_order_comments WHERE id = $1', [commentId])).rows
      assert.equal(comments[0].body, '新增或编辑的评论')
      assert.equal(comments[0].comment_type, 'private')
      assert.ok(comments[0].withdrawn_at)
      const expectedRecipients = [options.sales ?? 'other-sales', options.handler === undefined ? 'other-follow' : options.handler]
        .filter(value => value && value !== 'actor')
      assert.equal((await db.query('SELECT * FROM notifications')).rows.length, options.status === '待指派跟单员' ? 0 : expectedRecipients.length)
    })
  }
  await t.test('ordinary order ownership never grants editing or withdrawing someone else’s comment', async () => {
    await reset(['sales', 'workspace_reader'], { sales: 'actor', author: 'other-author' })
    const before = await snapshot()
    for (const method of ['type', 'edit', 'withdraw'] as const) assert.equal((await mutate(method)).statusCode, 403, method)
    assert.deepEqual(await snapshot(), before)
  })
  for (const locked of [{ source: 'business_note' }, { approval: 'confirm_cad' }]) {
    await t.test('source and workflow comments retain their content protection: ' + JSON.stringify(locked), async () => {
      await reset(['sales', 'workspace_editor'], { sales: 'actor', ...locked })
      const before = await snapshot()
      for (const method of ['edit', 'withdraw'] as const) assert.equal((await mutate(method)).statusCode, 400, method)
      assert.deepEqual(await snapshot(), before)
    })
  }
  await t.test('comment reads and all mutations retain test-record isolation even for an administrator with editor scope', async () => {
    await reset(['super_admin', 'workspace_editor'], { payload: { [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID } })
    const before = await snapshot()
    assert.equal((await read()).statusCode, 404)
    for (const method of methods) assert.equal((await mutate(method)).statusCode, 404, method)
    assert.deepEqual(await snapshot(), before)
  })
})
