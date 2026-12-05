import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import type { DocumentKind, DocumentRelationshipGraph, DocumentRelationshipPage } from '../../shared/document-relationships.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { registerDocumentRelationshipRoutes } from './document-relationship-routes.js'

const isolatedUrl = process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined

test('reads recorded branches in both directions without crossing business visibility', { skip: !isolatedUrl }, async (context) => {
  const url = new URL(isolatedUrl!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /^\/aibj_ci_[0-9a-f]{16}$/)
  const pool = new Pool({ connectionString: isolatedUrl, statement_timeout: 7_000 })
  const app = Fastify()
  context.after(async () => { await app.close(); await pool.end() })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'document-relationship-test', FEISHU_APP_SECRET: 'test', PRODUCTION_WORKSPACE_TEST_ONLY: 'false' })
  await app.register(cookie)
  await registerDocumentRelationshipRoutes(app, config, pool)

  async function person(unionId: string, role: string) {
    const session = randomUUID()
    const user = await pool.query<{ id: string }>(`INSERT INTO users (name, feishu_union_id) VALUES ($1, $1)
      ON CONFLICT (feishu_union_id) DO UPDATE SET is_active = true RETURNING id`, [unionId])
    const userId = user.rows[0]!.id
    await pool.query('INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2 ON CONFLICT DO NOTHING', [userId, role])
    await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, $2, now() + interval '1 hour')", [session, unionId])
    return { userId, session }
  }
  const admin = await person('relation-admin', 'super_admin')
  const sales = await person('relation-sales', 'sales')
  const testOwner = await person(TEST_RECORD_OWNER_UNION_ID, 'super_admin')
  const simulation = randomUUID()
  await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at, acting_as_role) VALUES ($1, $2, $2, now() + interval '1 hour', 'sales')", [simulation, TEST_RECORD_OWNER_UNION_ID])

  async function quote(owner = sales.userId, salesperson = 'relation-sales') {
    const id = randomUUID()
    await pool.query("INSERT INTO quotes (id, owner_id, status, payload) VALUES ($1, $2, 'approved', $3)",
      [id, owner, { fields: { SKU: '同款SKU', 业务员: [{ union_id: salesperson }] } }])
    return id
  }
  async function production(quoteId: string, options: { source?: string; skip?: boolean } = {}) {
    const id = randomUUID()
    await pool.query(`INSERT INTO production_orders (id, quote_id, quote_version, salesperson_union_id, create_method, source_production_order_id, payload, sku, order_type)
      VALUES ($1, $2, 1, 'relation-sales', $3, $4, $5, '同款SKU', $6)`,
    [id, quoteId, options.source ? 'sample_to_bulk' : 'quote_system', options.source ?? null, { skipLaborConfirmation: options.skip === true }, options.source ? '大货' : '样品'])
    return id
  }
  async function laborAndContract(productionId: string, orderAnchor?: string, laborStatus = '审核通过', sku = '工费合同SKU') {
    const parentId = randomUUID(), laborId = randomUUID(), contractId = randomUUID()
    await pool.query(`INSERT INTO production_quotes (id, source_base_token, source_table_id, production_order_id, source_production_quote_id, labor_status, contract_status, payload)
      VALUES ($1, 'relation-base', 'relation-table', $2, $3, $4, '未下发', $5)`, [parentId, productionId, orderAnchor ?? null, laborStatus, { fields: { SKU: sku } }])
    await pool.query('INSERT INTO labor_fee_confirmations (id, production_quote_id) VALUES ($1, $2)', [laborId, parentId])
    await pool.query("INSERT INTO supplier_contracts (id, production_quote_id, supplier_name) VALUES ($1, $2, '关系验收供应商')", [contractId, parentId])
    return { parentId, laborId, contractId }
  }
  async function sync(from: string, to: string, applied: boolean) {
    await pool.query(`INSERT INTO quote_sync_drafts (source_quote_id, target_quote_id, source_version, material, style, applied_at)
      VALUES ($1, $2, 1, '银', '戒指', CASE WHEN $3 THEN now() ELSE NULL END)`, [from, to, applied])
  }
  const quoteA = await quote()
  const syncA = await quote(), syncB = await quote(admin.userId, 'relation-admin'), draftQuote = await quote(), unrelated = await quote()
  const testQuote = await quote(testOwner.userId, TEST_RECORD_OWNER_UNION_ID)
  const otherTestQuote = await quote(testOwner.userId, TEST_RECORD_OWNER_UNION_ID)
  const orderA = await production(quoteA), orderB = await production(quoteA, { skip: true })
  const bulk = await production(quoteA, { source: orderA })
  const chain = await laborAndContract(orderA), direct = await laborAndContract(orderB)
  const pending = await laborAndContract(bulk, undefined, '报价处理')
  await pool.query("UPDATE production_orders SET payload = payload || '{\"followerSku\":\"未下发跟单SKU\"}'::jsonb WHERE id = $1", [orderA])
  await sync(quoteA, syncA, true)
  await sync(quoteA, syncA, true)
  await sync(syncA, quoteA, true)
  await sync(quoteA, syncB, true)
  await sync(quoteA, draftQuote, false)
  await sync(quoteA, testQuote, true)
  await sync(testQuote, otherTestQuote, true)
  await pool.query("INSERT INTO audit_logs (entity_type, entity_id, action, after_value, source) VALUES ('quote', $1, 'quote.copy', $2, 'web')", [syncA, { sourceQuoteId: quoteA }])

  const request = (kind: DocumentKind, id: string, direction = 'downstream', session = admin.session, page = 1) => app.inject({
    method: 'GET', url: `/api/document-relationships/${kind}/${id}?direction=${direction}&page=${page}`,
    headers: { cookie: `${config.AUTH_SESSION_COOKIE}=${session}` },
  })
  const read = async (...args: Parameters<typeof request>) => {
    const response = await request(...args)
    assert.equal(response.statusCode, 200, response.body)
    assert.match(response.headers['cache-control'] ?? '', /no-store/)
    return response.json<DocumentRelationshipPage>()
  }
  const mapping = (result: DocumentRelationshipPage) => Object.fromEntries(result.items.map((item) => [item.node.id, item.relations]))

  assert.deepEqual(mapping(await read('quotation', quoteA)), {
    [syncA]: ['quote_copy', 'quote_sync'], [syncB]: ['quote_sync'], [orderA]: ['quote_order'], [orderB]: ['quote_order'],
  })
  assert.deepEqual(mapping(await read('quotation', quoteA, 'upstream')), { [syncA]: ['quote_sync'] })
  assert.deepEqual(mapping(await read('quotation', quoteA, 'downstream', sales.session)), {
    [syncA]: ['quote_copy', 'quote_sync'], [orderA]: ['quote_order'], [orderB]: ['quote_order'],
  })
  assert.deepEqual(mapping(await read('production', orderA)), { [bulk]: ['production_bulk'], [chain.laborId]: ['production_labor'] })
  assert.deepEqual(mapping(await read('labor', chain.laborId)), { [chain.contractId]: ['labor_contract'] })
  assert.deepEqual(mapping(await read('contract', chain.contractId, 'upstream')), { [chain.laborId]: ['labor_contract'] })
  assert.deepEqual(mapping(await read('contract', direct.contractId, 'upstream')), { [orderB]: ['production_contract'] })
  assert.deepEqual(mapping(await read('production', orderB)), { [direct.contractId]: ['production_contract'] })
  assert.deepEqual(mapping(await read('labor', pending.laborId)), {})
  assert.deepEqual(mapping(await read('production', orderA, 'downstream', sales.session)), { [bulk]: ['production_bulk'] })
  assert.deepEqual(mapping(await read('quotation', unrelated)), {})
  assert.equal((await request('labor', chain.laborId, 'upstream', sales.session)).statusCode, 404)
  assert.equal((await request('quotation', testQuote)).statusCode, 404)
  assert.equal((await request('quotation', testQuote, 'upstream', simulation)).statusCode, 404)
  assert.deepEqual(mapping(await read('quotation', testQuote, 'upstream', testOwner.session)), {})
  assert.deepEqual(mapping(await read('quotation', testQuote, 'downstream', testOwner.session)), { [otherTestQuote]: ['quote_sync'] })
  assert.ok((await read('quotation', quoteA)).root.businessId?.startsWith('BJ'))

  for (let index = 0; index < 9; index++) await sync(quoteA, await quote(), true)
  const first = await read('quotation', quoteA)
  const second = await read('quotation', quoteA, 'downstream', admin.session, 2)
  assert.equal(first.hasMore, true)
  assert.equal(first.items.length, 10)
  assert.equal(second.hasMore, false)
  assert.equal(second.items.length, 3)
  assert.equal(new Set([...first.items, ...second.items].map((item) => item.node.id)).size, 13)

  const graphRequest = (kind: DocumentKind, id: string, session = admin.session) => app.inject({
    method: 'GET', url: `/api/document-relationships/${kind}/${id}/graph`,
    headers: { cookie: `${config.AUTH_SESSION_COOKIE}=${session}` },
  })
  const readGraph = async (...args: Parameters<typeof graphRequest>) => {
    const response = await graphRequest(...args)
    assert.equal(response.statusCode, 200, response.body)
    assert.match(response.headers['cache-control'] ?? '', /no-store/)
    return response.json<DocumentRelationshipGraph>()
  }
  let deepQuote = syncA
  for (let depth = 0; depth < 5; depth++) {
    const target = await quote()
    await sync(deepQuote, target, true)
    deepQuote = target
  }
  const hiddenBridge = await quote()
  await sync(syncB, hiddenBridge, true)

  const graph = await readGraph('contract', chain.contractId)
  assert.equal(graph.root.id, chain.contractId)
  assert.equal(graph.root.sku, '工费合同SKU')
  assert.equal(graph.nodes.find(({ id }) => id === quoteA)?.sku, '同款SKU')
  assert.equal(graph.nodes.find(({ id }) => id === orderA)?.sku, '未下发跟单SKU')
  assert.equal(graph.nodes.find(({ id }) => id === chain.laborId)?.sku, '工费合同SKU')
  assert.equal(graph.nodes.find(({ id }) => id === chain.contractId)?.sku, '工费合同SKU')
  const graphIds = graph.nodes.map(({ id }) => id)
  assert.equal(new Set(graphIds).size, graphIds.length)
  for (const id of [...first.items, ...second.items].map(({ node }) => node.id).concat(deepQuote, direct.contractId, bulk, hiddenBridge)) {
    assert.ok(graphIds.includes(id), `missing connected document ${id}`)
  }
  for (const id of [testQuote, otherTestQuote, unrelated, draftQuote, pending.contractId]) assert.ok(!graphIds.includes(id))
  assert.deepEqual(graph.edges.filter(({ from, to }) => from.id === quoteA && to.id === syncA).map(({ relations }) => relations), [['quote_copy', 'quote_sync']])
  assert.equal(graph.edges.filter(({ from, to }) => from.id === syncA && to.id === quoteA).length, 1)
  const salesGraph = await readGraph('quotation', quoteA, sales.session)
  assert.equal(salesGraph.nodes.find(({ id }) => id === orderA)?.sku, '同款SKU')
  assert.equal((await read('production', orderA, 'upstream', sales.session)).root.sku, '同款SKU')
  await pool.query("UPDATE production_quotes SET contract_status = '已下发' WHERE id = $1", [chain.parentId])
  assert.equal((await readGraph('production', orderA, sales.session)).root.sku, '未下发跟单SKU')
  for (const id of [syncB, hiddenBridge, chain.laborId, chain.contractId, testQuote]) assert.ok(!salesGraph.nodes.some((node) => node.id === id))
  assert.ok(salesGraph.nodes.some(({ id }) => id === deepQuote))
  assert.equal((await graphRequest('quotation', testQuote)).statusCode, 404)
  assert.equal((await graphRequest('quotation', testQuote, simulation)).statusCode, 404)
  const testGraph = await readGraph('quotation', testQuote, testOwner.session)
  assert.deepEqual(new Set(testGraph.nodes.map(({ id }) => id)), new Set([testQuote, otherTestQuote]))
  const emptyGraph = await readGraph('quotation', unrelated)
  assert.deepEqual(emptyGraph.nodes.map(({ id }) => id), [unrelated])
  assert.deepEqual(emptyGraph.edges, [])
})
