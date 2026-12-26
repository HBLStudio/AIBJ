import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { SUPPLIER_ROSTER_NAME_FIELD, SUPPLIER_ROSTER_PURCHASER_FIELD, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'

const isolatedUrl = process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined

test('a returned production order saves the selected supplier and reuses the original labor and contract on confirmation', { skip: !isolatedUrl }, async (context) => {
  const url = new URL(isolatedUrl!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /^\/aibj_ci_[0-9a-f]{16}$/)
  const pool = new Pool({ connectionString: isolatedUrl, statement_timeout: 7_000 })
  const app = Fastify()
  context.after(async () => { await app.close(); await pool.end() })
  const config = loadConfig({ NODE_ENV: 'test', PRODUCTION_WORKSPACE_TEST_ONLY: 'false', BUSINESS_DATA_DIR: process.env.BUSINESS_DATA_DIR })
  await app.register(cookie)
  await registerProductionWorkspaceRoutes(app, config, pool)

  const tag = 'RETURN-SUPPLIER-' + randomUUID().slice(0, 8)
  async function person(role: string, label: string) {
    const unionId = tag + '-' + label
    const session = randomUUID()
    await pool.query(`
      WITH person AS (INSERT INTO users (name, feishu_union_id) VALUES ($1, $1) RETURNING id)
      INSERT INTO role_assignments (user_id, role_id) SELECT person.id, roles.id FROM person, roles WHERE roles.code = $2`, [unionId, role])
    await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, $2, now() + interval '1 hour')", [session, unionId])
    return { unionId, headers: { cookie: config.AUTH_SESSION_COOKIE + '=' + session } }
  }
  const follower = await person('order_follower', 'follower')
  const other = await person('order_follower', 'other')
  const quoter = await person('quoter', 'quoter')
  const purchaser = await person('purchaser', 'purchaser')
  const supplier = '新供应商 ' + tag
  const originalSupplier = '原供应商'
  await pool.query('INSERT INTO reference_records (category, feishu_record_id, payload) VALUES ($1, $2, $3)', [
    SUPPLIER_ROSTER_TABLE, 'rec-' + tag, { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: supplier, [SUPPLIER_ROSTER_PURCHASER_FIELD]: purchaser.unionId } },
  ])
  const productionId = randomUUID()
  const quoteId = randomUUID()
  const laborId = randomUUID()
  const contractId = randomUUID()
  await pool.query(`INSERT INTO production_orders (id, handler_union_id, create_method, payload, sku, order_type, workflow_status)
    VALUES ($1, $2, 'manual', $3, $4, '样品', '待确认供应商')`, [productionId, follower.unionId, {
    sku: tag, followerSku: tag, needsCadConfirmation: false, followerRequirements: '沿原资料生产',
    material: 'S925', orderQuantity: 1, supplier: originalSupplier, quoterUnionId: quoter.unionId,
    finalConfirmationImages: [{ file_token: 'test-only', name: '确认图.png', content_type: 'image/png' }],
  }, tag])
  await pool.query(`INSERT INTO production_quotes (id, source_base_token, source_table_id, production_order_id, supplier_name, labor_status, contract_status, payload)
    VALUES ($1, 'local', 'production_orders', $2, $3, '退回跟单', '未下发', '{}')`, [quoteId, productionId, originalSupplier])
  await pool.query(`INSERT INTO labor_fee_confirmations (id, production_quote_id, status, snapshot)
    VALUES ($1, $2, '退回跟单', '{"fields":{"工费":18}}')`, [laborId, quoteId])
  await pool.query(`INSERT INTO supplier_contracts (id, production_quote_id, status, supplier_name, payload)
    VALUES ($1, $2, '未下发', $3, '{"fields":{"最终价格":25}}')`, [contractId, quoteId, originalSupplier])

  const listUrl = '/api/production-workspace?query=' + tag
  const saveUrl = '/api/production-workspace/' + productionId + '/supplier-draft'
  const save = (headers = follower.headers) => app.inject({ method: 'PATCH', url: saveUrl, headers, payload: { supplier } })
  const listRecord = async () => {
    const response = await app.inject({ method: 'GET', url: listUrl, headers: follower.headers })
    assert.equal(response.statusCode, 200, response.body)
    const { records } = response.json<{ records: Array<Record<string, unknown>> }>()
    assert.equal(records.length, 1)
    return records[0]!
  }
  const linked = async () => (await pool.query(`SELECT pq.id, pq.supplier_name, pq.purchaser_union_id,
    l.id AS labor_id, l.status AS labor_status, l.snapshot #>> '{fields,工费}' AS fee,
    c.id AS contract_id, c.status AS contract_status, c.supplier_name AS contract_supplier,
    c.payload #>> '{fields,最终价格}' AS price
    FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
    JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
    WHERE pq.production_order_id = $1 AND pq.deleted_at IS NULL`, [productionId])).rows
  const before = await linked()
  const initial = await listRecord()
  assert.equal(initial.supplier, originalSupplier)
  assert.equal(initial.laborStatus, '退回跟单')
  assert.equal(initial.orderStatus, '未下发')
  assert.equal(initial.hasLinkedQuote, true)
  assert.equal((await save(other.headers)).statusCode, 409)

  // A direct link plus a different active historical link must stay read-only.
  const legacyKey = 'rec-legacy-' + tag
  await pool.query('UPDATE production_orders SET feishu_record_id = $2 WHERE id = $1', [productionId, legacyKey])
  await pool.query(`INSERT INTO production_quotes (source_base_token, source_table_id, production_record_id, feishu_record_id, payload)
    VALUES ('fixture', 'historic', $1, $2, '{}')`, [legacyKey, 'rec-link-' + tag])
  assert.equal((await listRecord()).supplierDraftLinkConflict, true)
  assert.equal((await save()).statusCode, 409)
  await pool.query('UPDATE production_orders SET feishu_record_id = NULL WHERE id = $1', [productionId])

  const saved = await save()
  assert.equal(saved.statusCode, 200, saved.body)
  const record = await listRecord()
  assert.equal(record.supplier, supplier)
  assert.equal(record.status, '待确认供应商')
  assert.deepEqual(await linked(), before)

  const submitted = await app.inject({ method: 'POST', url: '/api/production-workspace/' + productionId + '/actions', headers: follower.headers,
    payload: { action: 'confirm_supplier', supplier, quoterUnionId: quoter.unionId, needLaborConfirmation: true },
  })
  assert.equal(submitted.statusCode, 200, submitted.body)
  assert.deepEqual(await linked(), [{
    id: quoteId, labor_id: laborId, contract_id: contractId, labor_status: '报价处理', contract_status: '未下发',
    supplier_name: supplier, contract_supplier: supplier, purchaser_union_id: purchaser.unionId, fee: '18', price: '25',
  }])
  assert.equal((await listRecord()).status, '工费确认中')
  assert.equal((await save()).statusCode, 409)
})
