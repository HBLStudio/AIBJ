import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../shared/config.js'
import { buildApp } from '../api/src/app.js'

const config = loadConfig()
if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required')
const schema = 'verify_business_queries_' + randomUUID().replaceAll('-', '')
if (!/^verify_business_queries_[a-f0-9]{32}$/.test(schema)) throw new Error('unsafe_test_schema')
const client = new Client({ connectionString: config.DATABASE_URL })
const localId = randomUUID()
let created = false
await client.connect()
try {
  await client.query('CREATE SCHEMA ' + schema)
  created = true
  await client.query('SET search_path TO ' + schema + ', public')
  for (const name of (await readdir('db/migrations')).filter((name) => name.endsWith('.sql')).sort()) {
    await client.query('BEGIN')
    await client.query(await readFile('db/migrations/' + name, 'utf8'))
    await client.query('COMMIT')
  }
  const date = '2026-10-26T02:00:00Z'
  const quote = (await client.query('INSERT INTO quotes (feishu_record_id,status,payload,created_at) VALUES ($1,$2,$3,$4) RETURNING id', ['rec_test_quote', 'approved', { fields: { SKU: 'ID-TEST', 识别状态: '识别成功', 产品描述: 'ID test' } }, date])).rows[0].id
  const production = (await client.query('INSERT INTO production_orders (quote_id,quote_version,order_type,created_at) VALUES ($1,1,$2,$3) RETURNING id', [quote, '样品', date])).rows[0].id
  const pq = (await client.query('INSERT INTO production_quotes (source_base_token,source_table_id,feishu_record_id,production_order_id,labor_status,contract_status,payload) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', ['test', 'test', 'rec_test_pq', production, '审核通过', '未下发', { fields: { 关联报价ID: 'rec_test_quote', SKU: 'ID-TEST' } }])).rows[0].id
  const labor = (await client.query('INSERT INTO labor_fee_confirmations (production_quote_id,created_at) VALUES ($1,$2) RETURNING id', [pq, date])).rows[0].id
  const contract = (await client.query('INSERT INTO supplier_contracts (production_quote_id,supplier_name,created_at) VALUES ($1,$2,$3) RETURNING id', [pq, '编号测试供应商', date])).rows[0].id
  // Only authentication is simulated; every business query executes against real tables.
  const pool = { query: async (sql: string, values?: unknown[]) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_probe', name: '编号测试', user_id: localId, acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
    return client.query(sql, values)
  } } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'id_probe', PRODUCTION_WORKSPACE_TEST_ONLY: 'false' }), pool)
  const headers = { cookie: 'id_probe=test' }
  try {
    for (const [prefix, list, detail, legacy] of [
      ['BJ', 'quotes', 'quotes', 'rec_test_quote'],
      ['SC', 'production-workspace', 'production-workspace', production],
      ['GF', 'labor-fee-confirmations', 'labor-fee-confirmations', 'rec_test_pq'],
      ['HT', 'supplier-contracts', 'supplier-contracts', 'rec_test_pq'],
    ]) {
      const businessId = prefix + '202610260001'
      const response = await app.inject({ url: '/api/' + list + '?query=' + businessId, headers })
      assert.equal(response.statusCode, 200, prefix + ' list: ' + response.body)
      const rows = response.json().records ?? response.json().quotes
      assert.equal(rows.length, 1, prefix + ' search must match its business ID')
      assert.equal(rows[0].businessId, businessId)
      for (const id of [businessId, legacy]) {
        const detailResponse = await app.inject({ url: '/api/' + detail + '/' + id, headers })
        assert.equal(detailResponse.statusCode, 200, prefix + ' detail: ' + detailResponse.body)
        assert.equal(detailResponse.json().businessId, businessId)
      }
      if (prefix === 'GF') assert.equal(rows[0].relatedQuoteBusinessId, 'BJ202610260001')
    }
    assert.equal((await client.query('SELECT count(*)::integer AS count FROM business_record_ids WHERE record_id=ANY($1::uuid[])', [[quote, production, labor, contract]])).rows[0].count, 4)
    console.info('PASS real SQL: four-module create, business-ID search, detail, legacy links and related quote business ID')
  } finally { await app.close() }
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  if (created) await client.query('DROP SCHEMA ' + schema + ' CASCADE')
  await client.end()
}
