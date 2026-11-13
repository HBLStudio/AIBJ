import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Client } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { loadConfig } from '../../shared/config.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { productionExtraColumnExpressions, productionListExtraPayloadSql, productionListExtraValues } from './production-order-list-extra-fields.js'

const connectionString = process.env.TEST_DATABASE_URL
test('attachment saves execute real PostgreSQL transactions using connection-private temporary tables', { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(connectionString!).hostname))
  const db = new Client({ connectionString, statement_timeout: 10_000 })
  await db.connect()
  t.after(() => db.end())
  await db.query(`
    SET search_path TO pg_temp;
    CREATE TEMP TABLE users (id uuid, feishu_union_id text, is_active boolean);
    CREATE TEMP TABLE roles (id uuid, code text);
    CREATE TEMP TABLE role_assignments (user_id uuid, role_id uuid, is_active boolean);
    CREATE TEMP TABLE production_orders (
      id uuid PRIMARY KEY, feishu_record_id text, create_method text, cad_result text, void_status text, remake_result text,
      handler_union_id text, salesperson_union_id text, workflow_status text, payload jsonb, sku text,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), deleted_at timestamptz, sync_status text
    );
    CREATE TEMP TABLE file_assets (
      id uuid PRIMARY KEY, storage_path text, original_name text, content_type text, byte_size bigint, sha256 text, access_scope text
    );
    CREATE TEMP TABLE audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid, acting_as_role text, action text, entity_type text,
      entity_id uuid, before_value jsonb, after_value jsonb, source text
    );
    CREATE TEMP TABLE outbox_messages (
      id uuid DEFAULT gen_random_uuid(), topic text, aggregate_type text, aggregate_id uuid, payload jsonb
    );
    CREATE TEMP TABLE jobs (
      job_type text, payload jsonb, idempotency_key text, available_at timestamptz
    );
    CREATE UNIQUE INDEX ON jobs (idempotency_key) WHERE idempotency_key IS NOT NULL;
  `)
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-attachment-pg-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const actorId = crypto.randomUUID()
  const orderId = crypto.randomUUID()
  const original = { origin: 'test', cadImages: [{ file_token: 'old-cad' }], productImages: [{ file_token: 'old-product' }] }
  await db.query(`INSERT INTO production_orders (id, feishu_record_id, create_method, salesperson_union_id, handler_union_id, workflow_status, payload)
    VALUES ($1, 'rec-test', 'manual', 'on-self', 'on-self', '待提交CAD', $2)`, [orderId, original])
  const app = Fastify()
  await app.register(cookie); await app.register(multipart)
  t.after(() => app.close())
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-self', user_id: actorId }] }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
      throw new Error('Unexpected query outside isolated transaction')
    },
    connect: async () => ({
      query: (sql: string, params?: unknown[]) => sql.includes('SELECT DISTINCT r.code')
        ? Promise.resolve({ rows: [{ code: 'super_admin' }] })
        : db.query(sql, params),
      release() {},
    }),
  } as never
  await registerProductionOrderSaveRoute(app, loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory }), pool)
  const send = (id: string, baseline: string[], bytes = 'new-image', mode = 'append', slot = 'cadImages') => {
    const payload = { attachmentModes: { [slot]: mode }, expectedAttachments: { [slot]: baseline }, attachmentMutationId: id }
    return app.inject({ method: 'PATCH', url: `/api/production-workspace/${orderId}`, headers: { cookie: 'aibj_session=test', 'content-type': 'multipart/form-data; boundary=pg-test' },
      payload: Buffer.from(`--pg-test\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(payload)}\r\n--pg-test\r\nContent-Disposition: form-data; name="${slot}"; filename="cad.png"\r\nContent-Type: image/png\r\n\r\n${bytes}\r\n--pg-test--\r\n`) })
  }
  const counts = async () => (await db.query(`SELECT (SELECT count(*)::int FROM file_assets) AS assets,
    (SELECT count(*)::int FROM audit_logs) AS audits, (SELECT count(*)::int FROM outbox_messages) AS outboxes,
    (SELECT count(*)::int FROM jobs) AS jobs`)).rows[0]
  const read = async () => (await db.query('SELECT payload FROM production_orders WHERE id = $1', [orderId])).rows[0].payload
  const id = crypto.randomUUID()

  await t.test('append and retry write one asset, full audit snapshots and one delivery job', async () => {
    const first = await send(id, ['old-cad'])
    assert.equal(first.statusCode, 200, first.body)
    assert.equal((await send(id, ['old-cad'])).statusCode, 200)
    assert.deepEqual(await counts(), { assets: 1, audits: 1, outboxes: 1, jobs: 1 })
    const saved = await read()
    assert.equal(saved.cadImages.length, 2); assert.deepEqual(saved.cadImages[0], { file_token: 'old-cad' })
    assert.equal(saved._attachmentMutation, undefined)
    const audit = (await db.query('SELECT * FROM audit_logs WHERE id = $1', [id])).rows[0]
    assert.equal(audit.actor_id, actorId); assert.equal(audit.entity_id, orderId)
    assert.equal(audit.after_value._attachmentMutation.unionId, 'on-self')
    assert.deepEqual(audit.before_value.cadImages, original.cadImages)
    assert.deepEqual(audit.after_value.cadImages, saved.cadImages)
    assert.deepEqual((await db.query('SELECT payload FROM outbox_messages')).rows[0].payload.fields.CAD图, saved.cadImages)
  })
  await t.test('stale baseline and changed operation content conflict without further writes', async () => {
    assert.equal((await send(crypto.randomUUID(), ['old-cad'])).statusCode, 409)
    assert.equal((await send(id, ['old-cad'], 'changed-bytes')).statusCode, 409)
    assert.deepEqual(await counts(), { assets: 1, audits: 1, outboxes: 1, jobs: 1 })
  })
  await t.test('audit failure rolls back both the row and inserted file assets', async () => {
    const before = await read()
    const baseline = before.cadImages.map((item: { asset_id?: string; file_token?: string }) => item.asset_id ?? item.file_token)
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT test_block_save CHECK (source <> 'web') NOT VALID")
    const result = await send(crypto.randomUUID(), baseline, 'replacement', 'replace')
    assert.equal(result.statusCode, 500, result.body)
    assert.deepEqual(await read(), before)
    assert.deepEqual(await counts(), { assets: 1, audits: 1, outboxes: 1, jobs: 1 })
    assert.equal((await fs.readdir(path.join(directory, 'production-order-assets', orderId))).length, 1)
    await db.query('ALTER TABLE audit_logs DROP CONSTRAINT test_block_save')
  })
  await t.test('locked stage blocks a new mutation and preserves the existing images', async () => {
    const before = await read()
    await db.query("UPDATE production_orders SET workflow_status = '已完成', handler_union_id = 'on-other' WHERE id = $1", [orderId])
    const result = await send(crypto.randomUUID(), before.cadImages.map((item: { asset_id?: string; file_token?: string }) => item.asset_id ?? item.file_token))
    assert.equal(result.statusCode, 409, result.body)
    assert.deepEqual(await read(), before)
    assert.deepEqual(await counts(), { assets: 1, audits: 1, outboxes: 1, jobs: 1 })
  })
  await t.test('final confirmation SQL list and filter agree with cleared and missing historical sources, then permit repaste', async () => {
    const historical = [{ file_token: 'historical-final', name: '历史确认图.png' }]
    for (const payload of [
      { fields: { finalConfirmationImages: historical } },
      { fields: { 最终确认图片: historical } },
      { finalConfirmationImages: [], fields: { finalConfirmationImages: historical, 最终确认图片: historical } },
    ]) {
      await db.query("UPDATE production_orders SET workflow_status = '待提交CAD', handler_union_id = 'on-self', payload = $2 WHERE id = $1", [orderId, { origin: 'test', ...payload }])
      const result = (await db.query(`SELECT ${productionListExtraPayloadSql(true)} AS projected,
        ${productionExtraColumnExpressions.finalConfirmationImages.expression} AS has_image FROM production_orders po CROSS JOIN (SELECT '{}'::jsonb AS payload) q WHERE po.id = $1`, [orderId])).rows[0]
      const cleared = 'finalConfirmationImages' in payload
      const displayed = productionListExtraValues(orderId, result.projected, true).finalConfirmationImages as Array<{ fileToken: string }>
      assert.equal(displayed.length, cleared ? 0 : 1)
      assert.equal(result.has_image, cleared ? '' : '1')
    }
    const result = await send(crypto.randomUUID(), [], 'repasted', 'replace', 'finalConfirmationImages')
    assert.equal(result.statusCode, 200, result.body)
    const saved = await read()
    assert.equal(saved.finalConfirmationImages.length, 1)
    assert.deepEqual(saved.fields.最终确认图片, saved.finalConfirmationImages)
    assert.equal((await send(crypto.randomUUID(), [], 'changed', 'replace', 'finalConfirmationImages')).statusCode, 409)
    assert.deepEqual(await read(), saved)
  })
})
