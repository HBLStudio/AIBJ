import assert from 'node:assert/strict'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { buildApp } from '../api/src/app.js'

if (process.env.AIBJ_TEST_MODE !== '1' || process.env.NODE_ENV !== 'test') throw new Error('Test environment required')
const connectionString = process.env.TEST_DATABASE_URL
if (!connectionString) throw new Error('TEST_DATABASE_URL is required')
const target = new URL(connectionString)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || !/test/i.test(decodeURIComponent(target.pathname))) {
  throw new Error('TEST_DATABASE_URL must identify a local disposable test database')
}
const client = new Client({ connectionString, statement_timeout: 10_000 })
const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`
const actorId = id(100)
let roles = ['super_admin']
const pool = {
  query: async (sql: string, values?: unknown[]) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_verification', user_id: actorId, name: '隔离验证', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: roles.map(code => ({ code })) }
    if (sql.includes('FROM quotes q') || sql.includes('FROM labor_fee_confirmations l')) return client.query(sql, values)
    throw new Error('Unexpected query in isolated workflow verification')
  },
} as never
const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'verification_session' }), pool)
let cases = 0
async function lookup(recordType: string, currentRecordId: string, afterAction: string, expected: string | null) {
  const query = new URLSearchParams({ recordType, currentRecordId, afterAction })
  const response = await app.inject({ method: 'GET', url: `/api/workflow/next?${query}`, headers: { cookie: 'verification_session=isolated' } })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { recordId: expected }, `${recordType}/${afterAction}/${currentRecordId}`)
  cases += 1
}
await client.connect()
try {
  await client.query('BEGIN')
  await client.query('SET LOCAL search_path TO pg_temp')
  await client.query('CREATE TEMP TABLE quotes (id uuid PRIMARY KEY, feishu_record_id text, deleted_at timestamptz, status text, payload jsonb, owner_id uuid, urgent_at timestamptz) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE quote_list_positions (quote_id uuid PRIMARY KEY REFERENCES quotes, position bigint UNIQUE NOT NULL) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE quote_quoter_access (quote_id uuid, quoter_union_id text) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE audit_logs (id uuid, entity_type text, entity_id uuid, action text, created_at timestamptz, before_value jsonb) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE business_record_ids (module text, record_id uuid, business_id text, PRIMARY KEY (module, record_id), UNIQUE (business_id)) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE production_quotes (id uuid PRIMARY KEY, feishu_record_id text, deleted_at timestamptz, labor_status text, effective_quoter_union_id text) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE labor_fee_confirmations (id uuid PRIMARY KEY, production_quote_id uuid, deleted_at timestamptz, updated_at timestamptz) ON COMMIT DROP')
  const payload = { fields: { 报价员: [{ union_id: 'on_verification' }] } }
  await client.query(`INSERT INTO pg_temp.quotes (id, feishu_record_id, status, payload, owner_id) VALUES
    ($1, 'rec-current', 'quote_review', $6, $5),
    ($2, 'rec-next', 'business_confirmation', $6, $5),
    ($3, 'rec-farther', 'business_confirmation', $6, $5),
    ($4, 'rec-later-position', 'business_confirmation', $6, $5)`, [id(1), id(2), id(3), id(4), actorId, payload])
  await client.query('INSERT INTO pg_temp.quote_list_positions VALUES ($1, 3), ($2, 4), ($3, 5), ($4, 2)', [id(1), id(2), id(3), id(4)])
  await client.query("INSERT INTO pg_temp.quote_quoter_access VALUES ($1, 'on_verification')", [id(1)])
  for (const [module, recordId, businessId] of [
    ['quotation', id(1), 'BJ202610290001'], ['quotation', id(2), 'BJ202610290002'],
    ['labor', id(11), 'GF202610290001'], ['labor', id(12), 'GF202610290002'],
  ]) await client.query('INSERT INTO pg_temp.business_record_ids VALUES ($1,$2,$3)', [module, recordId, businessId])
  for (const afterAction of ['submit_review', 'approve']) {
    roles = afterAction === 'submit_review' ? ['sales'] : ['quoter']
    await client.query('UPDATE pg_temp.quotes SET status = $1 WHERE id <> $2', [afterAction === 'submit_review' ? 'business_confirmation' : 'quote_review', id(1)])
    await client.query('UPDATE pg_temp.quotes SET status = $1 WHERE id = $2', [afterAction === 'submit_review' ? 'quote_review' : 'approved', id(1)])
    for (const currentId of ['BJ202610290001', 'rec-current', id(1)]) await lookup('quote', currentId, afterAction, 'BJ202610290002')
    await lookup('quote', 'BJ202610299999', afterAction, null)
  }
  roles = ['super_admin']
  await client.query(`DELETE FROM pg_temp.business_record_ids WHERE module = 'quotation' AND record_id = $1`, [id(2)])
  await lookup('quote', 'BJ202610290001', 'approve', 'rec-next')
  await client.query('UPDATE pg_temp.quotes SET feishu_record_id = NULL WHERE id = $1', [id(2)])
  await lookup('quote', 'BJ202610290001', 'approve', id(2))
  await client.query(`UPDATE pg_temp.quotes SET payload = jsonb_build_object('fields', jsonb_build_object('识别状态', '识别中')) WHERE id = $1`, [id(2)])
  await lookup('quote', 'BJ202610290001', 'approve', 'rec-farther')
  await client.query('UPDATE pg_temp.quotes SET deleted_at = now() WHERE id = $1', [id(3)])
  await lookup('quote', 'BJ202610290001', 'approve', null)
  await client.query(`INSERT INTO pg_temp.production_quotes VALUES ($1,'rec-labor-current',NULL,'报价处理','on_verification'), ($2,'rec-labor-next',NULL,'报价处理','on_verification')`, [id(21), id(22)])
  await client.query(`INSERT INTO pg_temp.labor_fee_confirmations VALUES ($1,$2,NULL,'2026-10-29T04:00:00Z'), ($3,$4,NULL,'2026-10-29T03:00:00Z')`, [id(11), id(21), id(12), id(22)])
  for (const afterAction of ['submit_review', 'approve']) {
    roles = ['super_admin']
    await client.query('UPDATE pg_temp.production_quotes SET labor_status = $1', [afterAction === 'submit_review' ? '报价处理' : '老板审核'])
    for (const currentId of ['GF202610290001', 'rec-labor-current', id(11), id(21)]) await lookup('laborFee', currentId, afterAction, 'GF202610290002')
    await client.query('UPDATE pg_temp.production_quotes SET labor_status = $1 WHERE id = $2', [afterAction === 'submit_review' ? '老板审核' : '审核通过', id(21)])
    roles = afterAction === 'submit_review' ? ['quoter'] : ['boss']
    await lookup('laborFee', 'GF202610290001', afterAction, 'GF202610290002')
  }
  roles = ['super_admin']
  await client.query(`DELETE FROM pg_temp.business_record_ids WHERE module = 'labor' AND record_id = $1`, [id(12)])
  await lookup('laborFee', 'GF202610290001', 'approve', 'rec-labor-next')
  await client.query('UPDATE pg_temp.production_quotes SET feishu_record_id = NULL WHERE id = $1', [id(22)])
  await lookup('laborFee', 'GF202610290001', 'approve', id(12))
  await client.query('UPDATE pg_temp.labor_fee_confirmations SET deleted_at = now() WHERE id = $1', [id(12)])
  await lookup('laborFee', 'GF202610290001', 'approve', null)
  await client.query('ROLLBACK')
  console.info(`Workflow next verification passed: ${cases} cases; temporary transaction rolled back.`)
} catch (error) {
  await client.query('ROLLBACK')
  throw error
} finally {
  await app.close()
  await client.end()
}
