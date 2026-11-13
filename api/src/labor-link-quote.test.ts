import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

const laborRow = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  production_quote_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  feishu_record_id: 'rec_labor',
  production_record_id: 'prod-1',
  fields: { SKU: 'GSR1546-S-7' } as Record<string, unknown>,
  supplier_name: null,
  labor_type: '原始工费',
  labor_status: '报价处理',
  contract_status: '未下发',
  quoter_union_id: 'on_test',
  quoter_name: '测试用户',
  purchaser_union_id: null,
  purchaser_name: null,
  final_amount: null,
  final_price: null,
  final_plate_fee: null,
  sync_status: 'synced',
  updated_at: '2026-10-10T00:00:00.000Z',
  created_at: '2026-10-10T00:00:00.000Z',
}

const quoteRow = {
  id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  owner_id: 'user-id',
  feishu_record_id: 'recvLinkedQuote',
  status: 'approved',
  payload: { fields: { SKU: 'GSR1546-S-7', 客户名称: '测试客户', 产品描述: '银戒指' } },
  updated_at: '2026-10-09T02:00:00.000Z',
  created_at: '2026-10-09T01:00:00.000Z',
}

function sessionRow(role: string | null, actingAsRole: string | null = null) {
  return { union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: actingAsRole }
}

function mockPool(options: {
  role: string
  actingAsRole?: string | null
  labor?: typeof laborRow | null
  payload?: unknown
  quote?: typeof quoteRow | null
  candidates?: Array<Record<string, unknown>>
  policyActions?: string[]
  capturedSql?: string[]
  capturedWrites?: Array<{ sql: string; params?: unknown[] }>
}) {
  const capturedSql = options.capturedSql ?? []
  const labor = options.labor === null ? null : options.labor ?? laborRow
  const policyActions = options.policyActions ?? (['quoter', 'design_dev', 'super_admin'].includes(options.role)
    ? ['labor.related_quote.link', 'labor.design_dev_order.create']
    : options.role === 'labor_fee_reader' ? ['labor.reader_export'] : [])
  const query = async (sql: string, params?: unknown[]) => {
    options.capturedWrites?.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [sessionRow(options.role, options.actingAsRole ?? null)] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: policyActions.map((action_key) => ({ action_key })) }
    if (sql.includes('FROM role_assignments')) return { rows: options.role ? [{ code: options.role }] : [] }
    if (sql.includes('FROM quotes WHERE') && sql.includes('FOR SHARE')) {
      const quote = options.quote === undefined ? quoteRow : options.quote
      return { rows: quote ? [quote] : [] }
    }
    if (sql.includes('SELECT COUNT(*)::text AS total')) {
      capturedSql.push(sql)
      return { rows: [{ total: String(options.candidates?.length ?? 0) }] }
    }
    if (sql.includes('FROM quotes q') && sql.includes('OFFSET')) {
      capturedSql.push(sql)
      return { rows: options.candidates ?? [] }
    }
    if (sql.includes('FROM quotes q') && sql.includes('q.id::text = $1')) {
      const id = String(params?.[0] ?? '')
      const quote = options.quote === undefined ? quoteRow : options.quote
      if (!quote) return { rows: [] }
      if (quote.id === id || quote.feishu_record_id === id) return { rows: [quote] }
      return { rows: [] }
    }
    if (sql.includes('FOR UPDATE OF pq, l')) {
      return { rows: labor ? [{ ...labor, version: 1, payload: options.payload ?? { fields: labor.fields } }] : [] }
    }
    if (sql.includes('FROM labor_fee_confirmations')) {
      const id = String(params?.[0] ?? '')
      if (!labor) return { rows: [] }
      if (labor.id === id || labor.feishu_record_id === id || labor.production_quote_id === id) return { rows: [labor] }
      return { rows: [] }
    }
    if (sql.includes('SELECT payload FROM production_quotes')) {
      return { rows: [{ payload: options.payload ?? { fields: labor?.fields ?? {} } }] }
    }
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 1 }] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [], rowCount: 1 }
  }
  return {
    query,
    connect: async () => ({ query, release() {} }),
  } as never
}

test('registers labor related-quote routes next to labor sync', () => {
  const source = fs.readFileSync(new URL('./labor-link-quote.ts', import.meta.url), 'utf8')
  const appSource = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  const fieldsSource = fs.readFileSync(new URL('./labor-fields.ts', import.meta.url), 'utf8')
  assert.match(source, /\/api\/labor-fee-confirmations\/:recordId\/related-quote-candidates/)
  assert.match(source, /\/api\/labor-fee-confirmations\/:recordId\/related-quote/)
  assert.match(source, /quoteSearchCondition/)
  assert.match(source, /NULLIF\(BTRIM\(q\.feishu_record_id\), ''\) IS NOT NULL/)
  assert.match(source, /laborCanLinkRelatedQuote/)
  assert.match(source, /labor\.related_quote\.link/)
  assert.match(source, /insertLaborFeishuUpdate/)
  assert.match(source, /关联报价ID/)
  assert.doesNotMatch(source, /quoteScopeCondition/)
  assert.match(fieldsSource, /LABOR_FEISHU_LINK_FIELDS = \['关联报价ID'\]/)
  assert.match(appSource, /registerLaborLinkQuoteRoutes/)
})

test('related quote candidates search jewelry quotes with feishu record id', async () => {
  const capturedSql: string[] = []
  const pool = mockPool({
    role: 'quoter',
    capturedSql,
    candidates: [quoteRow],
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/labor-fee-confirmations/rec_labor/related-quote-candidates?page=1&pageSize=20&query=GSR1546',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  const body = response.json() as { candidates?: Array<{ recordId?: string; customer?: string; status?: string }> }
  assert.equal(body.candidates?.[0]?.recordId, 'recvLinkedQuote')
  assert.equal(body.candidates?.[0]?.customer, 'GSR1546-S-7')
  assert.equal(body.candidates?.[0]?.status, '审核通过')
  assert.ok(capturedSql.length >= 2)
  for (const sql of capturedSql) {
    assert.match(sql, /FROM quotes q/)
    assert.match(sql, /feishu_record_id/)
    assert.doesNotMatch(sql, /quote_quoter_access/)
    assert.doesNotMatch(sql, /bri\.business_id LIKE/)
  }
  const candidateList = capturedSql.find((sql) => sql.includes('LIMIT'))
  assert.match(candidateList ?? '', /LEFT JOIN business_record_ids quote_business/)
  assert.ok(capturedSql.some((sql) => sql.includes('COUNT(*)') && !sql.includes('quote_business')))
  await app.close()
})

test('related quote candidates reject boss and exclude the current related quote', async () => {
  const bossApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'boss', labor: { ...laborRow, labor_status: '老板审核' } }),
  )
  const bossResponse = await bossApp.inject({
    method: 'GET',
    url: '/api/labor-fee-confirmations/rec_labor/related-quote-candidates',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(bossResponse.statusCode, 403)
  assert.equal((bossResponse.json() as { error?: string }).error, 'labor_related_quote_forbidden')
  await bossApp.close()

  const capturedSql: string[] = []
  const linkedApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({
      role: 'quoter',
      labor: { ...laborRow, fields: { 关联报价ID: 'recvAlready' } },
      capturedSql,
      candidates: [quoteRow],
    }),
  )
  const linkedResponse = await linkedApp.inject({
    method: 'GET',
    url: '/api/labor-fee-confirmations/rec_labor/related-quote-candidates',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(linkedResponse.statusCode, 200)
  assert.ok(capturedSql.some((sql) => sql.includes('feishu_record_id') && sql.includes('<>')))
  await linkedApp.close()
})

test('linking a jewelry quote writes 关联报价ID and queues Feishu update', async () => {
  const capturedWrites: Array<{ sql: string; params?: unknown[] }> = []
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'quoter', capturedWrites }),
  )
  const response = await app.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/related-quote',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { quoteRecordId: 'recvLinkedQuote' },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { ok: true, relatedQuoteId: 'recvLinkedQuote' })
  assert.ok(capturedWrites.some(({ sql, params }) => sql.includes('UPDATE production_quotes') && JSON.stringify(params).includes('recvLinkedQuote')))
  assert.ok(capturedWrites.some(({ sql, params }) => sql.includes('UPDATE labor_fee_confirmations') && sql.includes('quote_id') && JSON.stringify(params).includes('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')))
  assert.ok(capturedWrites.some(({ sql, params }) => sql.includes('INSERT INTO outbox_messages') && JSON.stringify(params).includes('关联报价ID')))
  assert.ok(capturedWrites.some(({ sql, params }) => sql.includes('labor.related_quote.link') && JSON.stringify(params).includes('recvLinkedQuote')))
  await app.close()
})

test('linking rejects missing quote and quotes without feishu id, and can replace an existing link', async () => {
  const missingApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'quoter', quote: null }),
  )
  const missingResponse = await missingApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/related-quote',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { quoteRecordId: 'recvMissing' },
  })
  assert.equal(missingResponse.statusCode, 404)
  assert.equal((missingResponse.json() as { error?: string }).error, 'labor_related_quote_not_found')
  await missingApp.close()

  const noRecordApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'quoter', quote: { ...quoteRow, feishu_record_id: '' } }),
  )
  const noRecordResponse = await noRecordApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/related-quote',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { quoteRecordId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
  })
  assert.equal(noRecordResponse.statusCode, 409)
  assert.equal((noRecordResponse.json() as { error?: string }).error, 'labor_related_quote_missing_record_id')
  await noRecordApp.close()

  const capturedWrites: Array<{ sql: string; params?: unknown[] }> = []
  const replaceApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({
      role: 'quoter',
      labor: { ...laborRow, fields: { 关联报价ID: 'recvAlready' } },
      payload: { fields: { 关联报价ID: 'recvAlready' } },
      capturedWrites,
    }),
  )
  const replaceResponse = await replaceApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/related-quote',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { quoteRecordId: 'recvLinkedQuote' },
  })
  assert.equal(replaceResponse.statusCode, 200)
  assert.deepEqual(replaceResponse.json(), { ok: true, relatedQuoteId: 'recvLinkedQuote' })
  assert.ok(capturedWrites.some(({ sql, params }) => sql.includes('UPDATE production_quotes') && JSON.stringify(params).includes('recvLinkedQuote')))
  await replaceApp.close()
})
