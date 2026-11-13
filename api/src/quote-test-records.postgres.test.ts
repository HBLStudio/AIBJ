import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { quoteScopeCondition } from './quote-access.js'
import { assertQuoteSyncSourceRange, quoteSyncSourceSnapshot } from './quote-test-record-scope.js'
import { testRecordListSql } from './test-record-scope.js'
import { overviewRegularLaborSql } from './business-overview-test-scope.js'
import * as overview from './business-overview-query.js'
import * as period from './business-overview-period-sql.js'
import * as monthly from './business-overview-monthly-sql.js'
import { quoteSyncLaborCandidates } from './quote-sync-labor-candidates.js'
import { loadQuoteSyncLaborSource } from './quote-sync-labor-source.js'
import { registerQuoteSyncApplyRoutes } from './quote-sync-apply-routes.js'

test('quote isolation executes against connection-private copies of the actual schema', {
  skip: !process.env.TEST_DATABASE_URL || process.env.AIBJ_TEMP_TABLES_ONLY !== '1',
}, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  const db = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 })
  await db.connect()
  t.after(async () => { await db.query('ROLLBACK').catch(() => undefined); await db.end() })
  // Read table metadata only. All business reads/writes resolve to private,
  // empty copies; LIKE copies types/defaults/indexes, never rows or triggers.
  await db.query('SET search_path TO pg_temp, pg_catalog')
  const tables = await db.query<{ relname: string }>(`SELECT c.relname FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`)
  for (const { relname } of tables.rows) {
    const quoted = '"' + relname.replaceAll('"', '""') + '"'
    await db.query(`CREATE TEMP TABLE ${quoted} (LIKE public.${quoted} INCLUDING DEFAULTS INCLUDING INDEXES)`)
  }
  await db.query('BEGIN')
  const regular = randomUUID(), marked = randomUUID(), laborParent = randomUUID(), labor = randomUUID()
  const fields = { 材质: 'S925', 款式: '戒指' }
  await db.query(`INSERT INTO quotes(id,feishu_record_id,status,payload) VALUES
    ($1,'regular-source','business_confirmation',$3),($2,'test-source','business_confirmation',$4)`,
  [regular, marked, { fields }, { fields, testRecordOwnerUnionId: owner }])
  await db.query(`INSERT INTO production_quotes(id,source_base_token,source_table_id,feishu_record_id,payload)
    VALUES($1,'temp','temp','temp-labor',$2)`, [laborParent, { fields, testRecordOwnerUnionId: owner }])
  await db.query(`INSERT INTO labor_fee_confirmations(id,production_quote_id,snapshot)
    VALUES($1,$2,'{}')`, [labor, laborParent])

  await t.test('real quote visibility and list predicates preserve administrator and owner partitions', async () => {
    for (const unionId of ['on_other', owner]) {
      const fence = quoteScopeCondition({
        userId: null, unionId, isSuperAdmin: true, hasSalesRole: false, hasQuoterRole: false,
      }, () => { throw new Error('super administrator needs no bind values') }) ?? 'TRUE'
      const visible = await db.query(`SELECT q.id FROM quotes q WHERE ${fence}`)
      assert.equal(visible.rowCount, unionId === owner ? 2 : 1)
      for (const scope of ['', 'test']) {
        const list = await db.query(`SELECT q.id FROM quotes q WHERE ${fence} AND ${testRecordListSql('q', scope)}`)
        assert.deepEqual(list.rows.map(row => row.id), scope === 'test' ? (unionId === owner ? [marked] : []) : [regular])
      }
    }
  })

  await t.test('saved scope survives jsonb storage and old quote/labor drafts reject current test sources', async () => {
    for (const sourceLabor of [false, true]) {
      const draftId = randomUUID()
      await db.query(`INSERT INTO quote_sync_drafts(id,target_quote_id,source_quote_id,source_labor_id,
        source_version,material,style,source_fields,source_rows)
        VALUES($1,$2,$3,$4,1,'S925','戒指',$5,'[]')`,
      [draftId, regular, sourceLabor ? null : marked, sourceLabor ? labor : null, fields])
      const oldDraft = (await db.query('SELECT * FROM quote_sync_drafts WHERE id=$1', [draftId])).rows[0]!
      await assert.rejects(assertQuoteSyncSourceRange(db, { ...oldDraft, unionId: owner }), /sync_record_scope_mismatch/)
      await assertQuoteSyncSourceRange(db, { ...oldDraft, unionId: owner, scope: 'test' })
      await db.query('UPDATE quote_sync_drafts SET source_fields=$2 WHERE id=$1',
        [draftId, quoteSyncSourceSnapshot(fields, 'test')])
      const saved = (await db.query('SELECT * FROM quote_sync_drafts WHERE id=$1', [draftId])).rows[0]!
      assert.equal(saved.source_fields.testRecordSourceScope, 'test')
      assert.equal(saved.source_fields.testRecordOwnerUnionId, owner)
      await assert.rejects(assertQuoteSyncSourceRange(db, { ...saved, unionId: owner }), /sync_record_scope_mismatch/)
      // A damaged/changed source link cannot erase the persisted snapshot scope.
      await assert.rejects(assertQuoteSyncSourceRange(db, {
        ...saved, source_quote_id: regular, source_labor_id: null, unionId: owner,
      }), /sync_record_scope_mismatch/)
    }
    const unchanged = (await db.query('SELECT payload,version FROM quotes WHERE id=$1', [regular])).rows[0]!
    assert.deepEqual(unchanged.payload, { fields })
    assert.equal(Number(unchanged.version), 1)
  })

  await t.test('actual labor candidate/source SQL and every overview SQL parse with current column types', async () => {
    for (const scope of ['', 'test']) {
      await quoteSyncLaborCandidates(db as never, { material: 'S925', style: '戒指', unionId: owner, query: { scope }, filters: [] })
      assert.equal(await loadQuoteSyncLaborSource(db, randomUUID(), { unionId: owner, scope }), null)
    }
    const regularLabor = await db.query(`SELECT l.id FROM labor_fee_confirmations l WHERE ${overviewRegularLaborSql()}`)
    assert.equal(regularLabor.rowCount, 0, 'a marked parent must exclude an old unmarked labor snapshot')
    let checked = 0
    for (const [name, sql] of Object.entries({ ...overview, ...period, ...monthly })) {
      if (typeof sql !== 'string') continue
      const arity = Math.max(0, ...[...sql.matchAll(/\$(\d+)/g)].map(match => Number(match[1])))
      await db.query(`EXPLAIN (COSTS OFF) ${sql}`, Array.from({ length: arity }, (_, index) => index ? '2100-01-01' : '2000-01-01'))
        .catch(error => { throw new Error(`${name}: ${(error as Error).message}`) })
      checked++
    }
    assert.ok(checked >= 15)
    const created = await db.query(overview.overviewCreatedSql, ['2000-01-01', '2100-01-01'])
    assert.equal(created.rows.reduce((sum, row) => sum + Number(row.quotes_created), 0), 1)
  })

  await t.test('actual apply endpoint rejects old test-source drafts and applied replays before changing a regular target', async () => {
    // End the fixture transaction in connection-private tables so the route can
    // use its real BEGIN/ROLLBACK boundary. No public rows are read or written.
    await db.query('COMMIT')
    const userId = randomUUID()
    const pool = {
      query: async (sql: string, values?: unknown[]) => {
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: owner, user_id: userId, name: '临时测试', acting_as_role: null }] }
        if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
        if (sql.includes('FROM permission_policies')) return { rows: [{ code: 'super_admin', role_code: 'super_admin', effect: 'allow' }] }
        return db.query(sql, values)
      },
      connect: async () => ({ query: db.query.bind(db), release() {} }),
    }
    const app = Fastify()
    await app.register(cookie)
    await registerQuoteSyncApplyRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'sync_test' }), pool as never)
    try {
      for (const sourceLabor of [false, true]) for (const alreadyApplied of [false, true]) {
        const draftId = randomUUID()
        await db.query(`INSERT INTO quote_sync_drafts(id,target_quote_id,source_quote_id,source_labor_id,
          source_version,material,style,source_fields,source_rows,applied_at,applied_version)
          VALUES($1,$2,$3,$4,1,'S925','戒指',$5,'[]',$6,$7)`,
        [draftId, regular, sourceLabor ? null : marked, sourceLabor ? labor : null, fields,
          alreadyApplied ? new Date() : null, alreadyApplied ? 2 : null])
        const before = (await db.query('SELECT payload,version,final_amount FROM quotes WHERE id=$1', [regular])).rows[0]!
        const draftBefore = (await db.query('SELECT source_fields,applied_at,applied_version FROM quote_sync_drafts WHERE id=$1', [draftId])).rows[0]!
        const response = await app.inject({
          method: 'POST', url: '/api/quotes/regular-source/sync-drafts/apply',
          headers: { cookie: 'sync_test=s' }, payload: { draftId },
        })
        assert.equal(response.statusCode, 409, response.body)
        assert.deepEqual(response.json(), { error: 'sync_record_scope_mismatch' })
        assert.deepEqual((await db.query('SELECT payload,version,final_amount FROM quotes WHERE id=$1', [regular])).rows[0], before)
        assert.deepEqual((await db.query('SELECT source_fields,applied_at,applied_version FROM quote_sync_drafts WHERE id=$1', [draftId])).rows[0], draftBefore)
        const effects = await db.query(`SELECT
          (SELECT count(*) FROM quote_snapshots WHERE quote_id=$1)
          + (SELECT count(*) FROM quote_calculations WHERE quote_id=$1)
          + (SELECT count(*) FROM quote_detail_sets WHERE quote_id=$1)
          + (SELECT count(*) FROM audit_logs WHERE entity_id=$1) AS total`, [regular])
        assert.equal(Number(effects.rows[0]!.total), 0)
      }
    } finally { await app.close() }
  })
})
