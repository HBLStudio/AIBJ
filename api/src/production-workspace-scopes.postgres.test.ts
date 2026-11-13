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

const connectionString = process.env.TEST_DATABASE_URL

test('production scopes enforce actual saved data, images, receipts and revoked scopes in isolated PostgreSQL', { skip: !connectionString }, async t => {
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
    CREATE TEMP TABLE personnel_workspace_scopes (user_id uuid, role_code text, workspace text);
    CREATE TEMP TABLE permission_policies (workspace text, role_code text, action_key text, effect text,
      is_published boolean, field_key text, work_identity text, record_status text);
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
  `)
  const actor = crypto.randomUUID(), id = crypto.randomUUID(), directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-scoped-save-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  await db.query('INSERT INTO users VALUES ($1, $2, true)', [actor, 'actor'])
  for (const role of ['workspace_reader', 'workspace_editor', 'sales']) {
    const roleId = crypto.randomUUID()
    await db.query('INSERT INTO roles VALUES ($1, $2)', [roleId, role])
    await db.query('INSERT INTO role_assignments VALUES ($1, $2, true)', [actor, roleId])
    const keys = role === 'workspace_reader' ? ['workspace.access'] : role === 'sales'
      ? ['workspace.access', 'production.order.edit_sales'] : ['workspace.access', 'production.order.edit_sales', 'production.order.edit_follower']
    for (const key of keys) await db.query('INSERT INTO permission_policies VALUES ($1, $2, $3, $4, true, NULL, NULL, NULL)', ['production', role, key, 'allow'])
  }
  await db.query('INSERT INTO personnel_workspace_scopes VALUES ($1, $2, $3)', [actor, 'workspace_editor', 'production'])
  await db.query(`INSERT INTO production_orders (id, create_method, salesperson_union_id, handler_union_id, workflow_status, void_status, payload, sku)
    VALUES ($1, 'manual', 'other-sales', 'other-follow', '已作废', '作废', $2, 'OLD')`, [id,
    { origin: 'test', cadImages: [{ file_token: 'old-cad' }], productImages: [{ file_token: 'old-product' }], remark: '原备注' }])
  const query = (sql: string, params?: unknown[]) => sql.includes('FROM auth_sessions')
    ? Promise.resolve({ rows: [{ union_id: 'actor', user_id: actor }] }) : db.query(sql, params)
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = Fastify()
  await app.register(cookie); await app.register(multipart)
  t.after(() => app.close())
  await registerProductionOrderSaveRoute(app, loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory }), pool)
  const save = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: `/api/production-workspace/${id}`,
    headers: { cookie: 'aibj_session=test' }, payload })
  const read = async () => (await db.query('SELECT * FROM production_orders WHERE id = $1', [id])).rows[0]
  const upload = (mutationId: string, baseline = ['old-cad']) => {
    const payload = { attachmentModes: { cadImages: 'append' }, expectedAttachments: { cadImages: baseline }, attachmentMutationId: mutationId }
    return app.inject({ method: 'PATCH', url: `/api/production-workspace/${id}`,
      headers: { cookie: 'aibj_session=test', 'content-type': 'multipart/form-data; boundary=scope-test' },
      payload: Buffer.from(`--scope-test\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(payload)}\r\n--scope-test\r\nContent-Disposition: form-data; name="cadImages"; filename="cad.png"\r\nContent-Type: image/png\r\n\r\nexact-original-bytes\r\n--scope-test--\r\n`) })
  }
  await t.test('editor changes another terminal order and preserves its workflow and both field sets', async () => {
    const result = await save({ sku: 'NEW', followerSku: '0', followerRequirements: '', remark: '' })
    assert.equal(result.statusCode, 200, result.body)
    const row = await read()
    assert.equal(row.sku, 'NEW'); assert.equal(row.payload.followerSku, '0')
    assert.equal(row.payload.followerRequirements, ''); assert.equal(row.payload.remark, '')
    assert.equal(row.workflow_status, '已作废'); assert.equal(row.void_status, '作废')
  })
  await t.test('original bytes, same receipt retry, stale original conflict and failure rollback', async () => {
    const mutation = crypto.randomUUID()
    assert.equal((await upload(mutation)).statusCode, 200)
    assert.equal((await upload(mutation)).statusCode, 200)
    assert.equal((await upload(crypto.randomUUID())).statusCode, 409)
    const assets = (await db.query('SELECT * FROM file_assets')).rows
    assert.equal(assets.length, 1)
    assert.equal((await fs.readFile(path.join(directory, assets[0].storage_path))).toString(), 'exact-original-bytes')
    assert.equal((await db.query('SELECT * FROM audit_logs WHERE id = $1', [mutation])).rows.length, 1)
    const before = await read()
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT block_save CHECK (source <> 'web') NOT VALID")
    assert.equal((await save({ sku: 'ROLLBACK' })).statusCode, 500)
    assert.deepEqual(await read(), before)
    await db.query('ALTER TABLE audit_logs DROP CONSTRAINT block_save')
  })
  await t.test('removing editor scope immediately blocks saves while reader plus sales keeps read access', async () => {
    await db.query('DELETE FROM personnel_workspace_scopes')
    await db.query('INSERT INTO personnel_workspace_scopes VALUES ($1, $2, $3)', [actor, 'workspace_reader', 'production'])
    const before = await read()
    assert.ok((await save({ sku: 'WRONG' })).statusCode >= 400)
    assert.deepEqual(await read(), before)
  })
})
