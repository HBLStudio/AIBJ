import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { registerWorkflowNextRoutes } from './workflow-next.js'

test('workflow next executes both ranges against private copies of the actual schema', {
  skip: !process.env.TEST_DATABASE_URL || process.env.AIBJ_TEMP_TABLES_ONLY !== '1',
}, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  const db = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 })
  await db.connect()
  t.after(async () => { await db.query('ROLLBACK').catch(() => undefined); await db.end() })
  await db.query('SET search_path TO pg_temp, pg_catalog')
  // LIKE reads schema metadata only; no public business rows or triggers are copied.
  for (const table of ['quotes', 'quote_list_positions', 'audit_logs', 'business_record_ids', 'production_quotes', 'labor_fee_confirmations']) {
    await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING INDEXES)`)
  }
  await db.query('BEGIN')
  let unionId = owner
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: unionId, user_id: randomUUID(), name: '临时测试', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ role_code: 'super_admin', effect: 'allow' }] }
      return db.query(sql, values)
    },
  }
  const app = Fastify()
  await app.register(cookie)
  await registerWorkflowNextRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'next_test' }), pool as never)
  t.after(() => app.close())
  const next = async (recordType: string, currentRecordId: string, afterAction: string, scope = '') => {
    const query = new URLSearchParams({ recordType, currentRecordId, afterAction, ...(scope ? { scope } : {}) })
    const response = await app.inject({ url: `/api/workflow/next?${query}`, headers: { cookie: 'next_test=s' } })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().recordId
  }
  const regularPayload = { fields: {} }
  const testPayload = { fields: {}, testRecordOwnerUnionId: owner }
  const quoteIds = Array.from({ length: 4 }, () => randomUUID())
  const laborIds = Array.from({ length: 4 }, () => randomUUID())
  const parentIds = Array.from({ length: 4 }, () => randomUUID())
  for (let index = 0; index < 4; index++) {
    const payload = index === 1 || index === 2 ? testPayload : regularPayload
    await db.query('INSERT INTO quotes(id,feishu_record_id,status,payload) VALUES($1,$2,$3,$4)',
      [quoteIds[index], `quote-${index}`, index < 2 ? 'quote_review' : 'business_confirmation', payload])
    await db.query('INSERT INTO quote_list_positions(quote_id,position) VALUES($1,$2)', [quoteIds[index], index + 1])
    await db.query(`INSERT INTO production_quotes(id,source_base_token,source_table_id,feishu_record_id,payload,labor_status)
      VALUES($1,'temp','temp',$2,$3,$4)`, [parentIds[index], `labor-${index}`, payload, index < 2 ? '老板审核' : '报价处理'])
    await db.query(`INSERT INTO labor_fee_confirmations(id,production_quote_id,updated_at)
      VALUES($1,$2,$3)`, [laborIds[index], parentIds[index], `2026-11-${20 - index}T00:00:00Z`])
    for (const [module, recordId, prefix] of [['quotation', quoteIds[index], 'BJ'], ['labor', laborIds[index], 'GF']]) {
      await db.query(`INSERT INTO business_record_ids(module,record_id,business_date,serial,business_id)
        VALUES($1,$2,'2026-11-13',$3,$4)`, [module, recordId, index + 1, `${prefix}20261113000${index + 1}`])
    }
  }

  for (const afterAction of ['submit_review', 'approve']) {
    await t.test(`quote ${afterAction} keeps current and next records in the requested range`, async () => {
      await db.query(`UPDATE quotes SET status = CASE WHEN id = ANY($1::uuid[]) THEN $2 ELSE $3 END`,
        [quoteIds.slice(0, 2), afterAction === 'approve' ? 'approved' : 'quote_review', afterAction === 'approve' ? 'quote_review' : 'business_confirmation'])
      for (const current of [quoteIds[0]!, 'quote-0', 'BJ202611130001']) {
        assert.equal(await next('quote', current, afterAction), 'BJ202611130004')
        assert.equal(await next('quote', current, afterAction, 'regular'), 'BJ202611130004')
        assert.equal(await next('quote', current, afterAction, 'test'), null)
      }
      for (const current of [quoteIds[1]!, 'quote-1', 'BJ202611130002']) {
        assert.equal(await next('quote', current, afterAction, 'test'), 'BJ202611130003')
        assert.equal(await next('quote', current, afterAction), null)
      }
      assert.equal(await next('quote', randomUUID(), afterAction), null)
    })
    await t.test(`labor ${afterAction} verifies its anchor before selecting a same-range candidate`, async () => {
      await db.query(`UPDATE production_quotes SET labor_status = CASE WHEN id = ANY($1::uuid[]) THEN $2 ELSE $3 END`,
        [parentIds.slice(0, 2), afterAction === 'approve' ? '审核通过' : '老板审核', afterAction === 'approve' ? '老板审核' : '报价处理'])
      for (const current of [laborIds[0]!, parentIds[0]!, 'labor-0', 'GF202611130001']) {
        assert.equal(await next('laborFee', current, afterAction), 'GF202611130004')
        assert.equal(await next('laborFee', current, afterAction, 'test'), null)
      }
      for (const current of [laborIds[1]!, parentIds[1]!, 'labor-1', 'GF202611130002']) {
        assert.equal(await next('laborFee', current, afterAction, 'test'), 'GF202611130003')
        assert.equal(await next('laborFee', current, afterAction), null)
      }
      assert.equal(await next('laborFee', randomUUID(), afterAction), null)
      assert.equal(await next('laborFee', 'missing-record', afterAction, 'test'), null)
    })
  }
  await t.test('another administrator keeps regular access but cannot enter test scope', async () => {
    unionId = 'on_other_admin'
    assert.equal(await next('quote', 'quote-0', 'approve'), 'BJ202611130004')
    assert.equal(await next('laborFee', 'labor-0', 'approve'), 'GF202611130004')
    for (const recordType of ['quote', 'laborFee']) {
      const response = await app.inject({
        url: `/api/workflow/next?recordType=${recordType}&currentRecordId=missing&afterAction=approve&scope=test`,
        headers: { cookie: 'next_test=s' },
      })
      assert.equal(response.statusCode, 403)
      assert.deepEqual(response.json(), { error: 'test_record_scope_forbidden' })
    }
  })
})
