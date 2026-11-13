import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerNotificationRoutes } from './notifications.js'
import { writeNotification } from './notification-writer.js'

test('notification migration, unread/search, stable pages and actor persistence on temporary PostgreSQL tables', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 5000 })
  await client.connect()
  t.after(async () => { await client.query('ROLLBACK'); await client.end() })
  await client.query('BEGIN')
  await client.query('SET LOCAL search_path TO pg_temp')
  await client.query(`CREATE TEMP TABLE notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipient_union_id text NOT NULL, notification_type text NOT NULL,
    title text NOT NULL, body text DEFAULT '', entity_type text, entity_id uuid, action_url text, source text,
    delivery_channel text, feishu_status text, dedupe_key text, read_at timestamptz, created_at timestamptz DEFAULT now());
    CREATE UNIQUE INDEX ON notifications(recipient_union_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
    CREATE TEMP TABLE users (id uuid, feishu_union_id text, name text);
    CREATE TEMP TABLE business_record_ids (module text, record_id uuid, business_id text);
    CREATE TEMP TABLE roles (id uuid, code text);
    CREATE TEMP TABLE role_assignments (role_id uuid, user_id uuid, is_active boolean);
    CREATE TEMP TABLE quotes (id uuid, payload jsonb);
    CREATE TEMP TABLE production_orders (id uuid, payload jsonb);
    CREATE TEMP TABLE production_quotes (id uuid, payload jsonb);
    CREATE TEMP TABLE labor_fee_confirmations (id uuid, snapshot jsonb, production_quote_id uuid);
    CREATE TEMP TABLE supplier_contracts (id uuid, payload jsonb, production_quote_id uuid);`)
  await client.query(await readFile(new URL('../../db/migrations/126_notification_actor.sql', import.meta.url), 'utf8'))
  await client.query(`INSERT INTO notifications(id, recipient_union_id, notification_type, title, entity_type, entity_id, read_at, created_at)
    SELECT ('00000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid, 'recipient', 'production.submit_cad', 'CAD图待确认', 'production_order',
      ('10000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
      CASE WHEN i > 30 THEN now() END,
      '2026-11-12 01:00:00.123456+00'::timestamptz FROM generate_series(1,65) i;
    INSERT INTO business_record_ids SELECT 'production', entity_id, 'SC20261112' || lpad(right(id::text,4),4,'0') FROM notifications;
    INSERT INTO users VALUES(gen_random_uuid(), 'actor', '真实操作人');`)
  const pool = { query: async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'recipient', user_id: null, gray_enabled: false }] }
    return client.query(sql, params)
  } } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test' }); const app = Fastify(); t.after(() => app.close())
  await app.register(cookie); await registerNotificationRoutes(app, config, pool)
  const headers = { cookie: config.AUTH_SESSION_COOKIE + '=isolated' }
  const first = (await app.inject({ url: '/api/notifications?limit=30', headers })).json()
  assert.equal(first.notifications.length, 30)
  assert.ok(first.notifications.every((row: { readAt: unknown }) => row.readAt))
  assert.equal(first.unreadCount, 30)
  const allIds = first.notifications.map((row: { id: string }) => row.id)
  let cursor = first.nextCursor
  while (cursor) {
    const next = (await app.inject({ url: '/api/notifications?' + new URLSearchParams({ cursor, limit: '30' }), headers })).json()
    allIds.push(...next.notifications.map((row: { id: string }) => row.id)); cursor = next.nextCursor
  }
  assert.equal(allIds.length, 65); assert.equal(new Set(allIds).size, 65)
  const unread = (await app.inject({ url: '/api/notifications?unread=true', headers })).json()
  assert.equal(unread.notifications.length, 20)
  assert.ok(unread.notifications.every((row: { readAt: unknown }) => row.readAt === null))
  const search = (await app.inject({ url: '/api/notifications?query=SC202611120001&unread=true', headers })).json()
  assert.equal(search.notifications.length, 1)
  assert.equal(search.notifications[0].actionUrl, '/production-orders?query=SC202611120001&status=all&category=&page=1')
  const none = (await app.inject({ url: '/api/notifications?query=%25', headers })).json()
  assert.equal(none.notifications.length, 0)
  const notice = { recipientUnionId: 'recipient', notificationType: 'production.comment', title: '新评论', dedupeKey: 'actor-test', actorUnionId: 'actor' }
  const id = await writeNotification(pool, notice)
  assert.ok(id); assert.equal(await writeNotification(pool, notice), id)
  assert.equal((await client.query('SELECT actor_union_id FROM notifications WHERE id=$1', [id])).rows[0].actor_union_id, 'actor')
  const other = await writeNotification(pool, { ...notice, recipientUnionId: 'another', dedupeKey: 'other-private', title: '他人资料' })
  const last = (await app.inject({ url: '/api/notifications?query=他人资料', headers })).json()
  assert.ok(other); assert.equal(last.notifications.length, 0)
  assert.equal((await app.inject({ method: 'POST', url: `/api/notifications/${other}/read`, headers })).statusCode, 404)
  assert.equal((await app.inject({ method: 'POST', url: `/api/notifications/${id}/read`, headers })).statusCode, 200)
  assert.ok((await app.inject({ url: `/api/notifications/${id}`, headers })).json().readAt)
  assert.equal((await app.inject({ method: 'POST', url: '/api/notifications/read-all', headers })).statusCode, 200)
  const empty = (await app.inject({ url: '/api/notifications?unread=true', headers })).json()
  assert.equal(empty.notifications.length, 0); assert.equal(empty.unreadCount, 0)
  assert.equal((await client.query('SELECT read_at FROM notifications WHERE id=$1', [other])).rows[0].read_at, null)
})
