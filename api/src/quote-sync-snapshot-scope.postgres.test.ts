import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { registerQuoteSyncCreateRoutes } from './quote-sync-create-routes.js'
import { registerQuoteSyncApplyRoutes } from './quote-sync-apply-routes.js'

test('old test snapshots cannot replay or apply to live regular sources in private actual-schema tables', {
  skip: !process.env.TEST_DATABASE_URL || process.env.AIBJ_TEMP_TABLES_ONLY !== '1',
}, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  const db = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 })
  await db.connect()
  t.after(async () => { await db.query('ROLLBACK').catch(() => undefined); await db.end() })
  // Read schema metadata only. No public business rows or triggers are copied;
  // all fixture and route statements resolve to this connection's private tables.
  await db.query('SET search_path TO pg_temp, pg_catalog')
  const tables = await db.query<{ relname: string }>(`SELECT c.relname FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')`)
  for (const { relname } of tables.rows) {
    const name = '"' + relname.replaceAll('"', '""') + '"'
    await db.query(`CREATE TEMP TABLE ${name} (LIKE public.${name} INCLUDING DEFAULTS INCLUDING INDEXES)`)
  }
  let unionId = owner
  const userId = randomUUID()
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: unionId, user_id: userId, name: '临时测试', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ code: 'super_admin', role_code: 'super_admin', effect: 'allow' }] }
      return db.query(sql, values)
    },
    connect: async () => ({ query: db.query.bind(db), release() {} }),
  }
  const app = Fastify()
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'snapshot_test' })
  registerQuoteSyncCreateRoutes(app, config, pool as never)
  registerQuoteSyncApplyRoutes(app, config, pool as never)
  t.after(() => app.close())
  const targetId = randomUUID(), sourceId = randomUUID(), parentId = randomUUID(), laborId = randomUUID()
  const liveFields = { 材质: 'S925', 款式: '戒指', 倒模重量: 1, 银价: 10, 银价来源: 'manual', 报价数量: 1 }
  await db.query(`INSERT INTO quotes(id,feishu_record_id,status,payload) VALUES
    ($1,'regular-target','business_confirmation',$3),($2,'regular-source','business_confirmation',$3)`,
  [targetId, sourceId, { fields: liveFields }])
  await db.query(`INSERT INTO production_quotes(id,source_base_token,source_table_id,feishu_record_id,payload,labor_status)
    VALUES($1,'temp','temp','regular-labor',$2,'报价处理')`, [parentId, { fields: liveFields }])
  await db.query('INSERT INTO labor_fee_confirmations(id,production_quote_id,snapshot) VALUES($1,$2,$3)',
    [laborId, parentId, { fields: liveFields }])
  const stateTables = ['quotes', 'production_quotes', 'labor_fee_confirmations', 'quote_sync_draft_requests',
    'quote_sync_drafts', 'quote_detail_sets', 'labor_detail_sets', 'quote_calculations', 'quote_snapshots',
    'audit_logs', 'outbox_messages', 'jobs', 'file_assets']
  const stateSql = `SELECT jsonb_build_object(${stateTables.map(name =>
    `'${name}', (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text), '[]'::jsonb) FROM ${name} r)`).join(',')}) AS state`
  const state = async () => (await db.query(stateSql)).rows[0]!.state
  type Operation = 'create-replay' | 'apply' | 'applied-replay'
  const prepare = async (sourceType: string, operation: Operation, sourceFields: Record<string, unknown>) => {
    const draftId = randomUUID(), key = randomUUID()
    await db.query(`INSERT INTO quote_sync_drafts(id,target_quote_id,source_quote_id,source_labor_id,
      source_version,material,style,source_fields,source_rows,applied_at,applied_version)
      VALUES($1,$2,$3,$4,1,'S925','戒指',$5,'[]',$6,$7)`,
    [draftId, targetId, sourceType === 'quote' ? sourceId : null, sourceType === 'labor' ? laborId : null, sourceFields,
      operation === 'applied-replay' ? new Date() : null, operation === 'applied-replay' ? 2 : null])
    if (operation === 'create-replay') await db.query(`INSERT INTO quote_sync_draft_requests(
      idempotency_key,owner_union_id,target_quote_id,source_quote_id,source_labor_id,draft_id) VALUES($1,$2,$3,$4,$5,$6)`,
    [key, unionId, targetId, sourceType === 'quote' ? sourceId : null, sourceType === 'labor' ? laborId : null, draftId])
    return { draftId, key }
  }
  const request = (sourceType: string, operation: Operation, saved: { draftId: string; key: string }, scope = '') =>
    app.inject({
      method: 'POST',
      url: `/api/quotes/regular-target/sync-drafts${operation === 'create-replay' ? '' : '/apply'}${scope ? `?scope=${scope}` : ''}`,
      headers: { cookie: 'snapshot_test=s', ...(operation === 'create-replay' ? { 'idempotency-key': saved.key } : {}) },
      payload: operation === 'create-replay' ? { sourceType, sourceRecordId: sourceType === 'quote' ? sourceId : laborId } : { draftId: saved.draftId },
    })

  for (const sourceType of ['quote', 'labor']) for (const actor of [owner, 'on_other_admin']) {
    for (const operation of ['create-replay', 'apply', 'applied-replay'] as const) {
      for (const evidence of ['person', 'saved-mark']) {
        await t.test(`${sourceType} ${actor === owner ? 'owner' : 'other admin'} ${operation} rejects old ${evidence} snapshot with a live regular source`, async () => {
          unionId = actor
          const snapshot = { ...liveFields, 倒模重量: 2, ...(evidence === 'person'
            ? { 采购员: [{ id: owner, id_type: 'union_id' }] } : { testRecordOwnerUnionId: owner }) }
          const saved = await prepare(sourceType, operation, snapshot)
          const before = await state()
          const response = await request(sourceType, operation, saved)
          assert.equal(response.statusCode, 409, response.body)
          assert.deepEqual(response.json(), { error: 'sync_record_scope_mismatch' })
          assert.deepEqual(await state(), before, 'rejected requests must leave business data, drafts, request keys, audits, files and queues unchanged')
        })
      }
    }
    await t.test(`${sourceType} ${actor === owner ? 'owner' : 'other admin'} can replay a genuinely regular old snapshot`, async () => {
      unionId = actor
      const saved = await prepare(sourceType, 'create-replay', { ...liveFields, 倒模重量: 2, 采购员: [{ id: 'on_unrelated', name: '黄彬琳' }] })
      const before = await state()
      const response = await request(sourceType, 'create-replay', saved)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().product.castingWeight, '2')
      assert.deepEqual(await state(), before)
    })
  }
  for (const sourceType of ['quote', 'labor']) for (const operation of ['create-replay', 'apply', 'applied-replay'] as const) {
    await t.test(`${sourceType} other admin cannot use test scope for ${operation}`, async () => {
      unionId = 'on_other_admin'
      const saved = await prepare(sourceType, operation, { ...liveFields, 倒模重量: 2, 采购员: [{ id: owner }] })
      const before = await state()
      const response = await request(sourceType, operation, saved, 'test')
      assert.equal(response.statusCode, 403)
      assert.deepEqual(response.json(), { error: 'test_record_scope_forbidden' })
      assert.deepEqual(await state(), before)
    })
  }
})
