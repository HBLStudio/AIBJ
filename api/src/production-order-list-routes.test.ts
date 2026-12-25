import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { productionViewSql } from '../../shared/production-order-workflow.js'
import { productionColumnFilterExpressions, productionListFromSql, productionListFromSqlFor, productionListSkuSql, productionSearchCondition, productionFollowerSkuPresentSql } from './production-order-list-query.js'

function assertSqlBindCount(sql: string, params: unknown[] = []) {
  const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
  const required = indexes.length ? Math.max(...indexes) : 0
  assert.equal(params.length, required, `SQL bind count mismatch for: ${sql}`)
}

test('production search queries business ids for SC prefix/digits and avoids UUID noise for normal terms', () => {
  const values: string[] = []
  const add = (value: string) => { values.push(value); return `$${values.length}` }
  const normal = productionSearchCondition('quote-sku', add)
  assert.doesNotMatch(normal, /po\.id::text ILIKE/)
  assert.doesNotMatch(normal, /business_record_ids/)
  assert.match(normal, /mabangOrder/)
  assert.deepEqual(values, ['%quote-sku%'])
  const uuidSql = productionSearchCondition('550e8400-e29b', add)
  assert.match(uuidSql, /po\.id::text ILIKE/)
  const byId = productionSearchCondition('sc202611020001', add)
  assert.match(byId, /module = 'production'/)
  assert.match(byId, /record_id = po\.id/)
  assert.equal(values.at(-1), 'SC202611020001%')
})

test('production count relations follow the predicate instead of the display joins', () => {
  assert.equal(productionListFromSqlFor('po.deleted_at IS NULL'), 'production_orders po')
  assert.match(productionListFromSqlFor(productionListSkuSql), /LEFT JOIN quotes q ON q\.id = po\.quote_id/)
  assert.doesNotMatch(productionListFromSqlFor(productionListSkuSql), /current_pq|LEFT JOIN users/)
  const orderStatus = productionListFromSqlFor(productionColumnFilterExpressions.orderStatus.expression)
  assert.match(orderStatus, /current_pq ON true/)
  assert.doesNotMatch(orderStatus, /LEFT JOIN quotes q|LEFT JOIN users/)
  const quoter = productionListFromSqlFor(productionColumnFilterExpressions.quoter.expression)
  assert.match(quoter, /current_pq ON true/)
  assert.match(quoter, /LEFT JOIN users quoter/)
  assert.doesNotMatch(quoter, /LEFT JOIN users follower|LEFT JOIN users sales|LEFT JOIN users purchaser/)
  assert.match(productionListFromSql, /LEFT JOIN quotes q/)
  assert.match(productionListFromSql, /current_pq ON true/)
  assert.match(productionListFromSql, /LEFT JOIN users purchaser/)
})

test('production list total applies column filters while summary keeps overall counts', async () => {
  const captured: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params })
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id', acting_as_role: null }] }
      }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [] }
      if (sql.includes('AS "todo"')) {
        return {
          rows: [
            { view: 'todo', count: '0' },
            { view: 'assign', count: '4' },
            { view: 'cad_submit', count: '69' },
            { view: 'cad', count: '1' },
            { view: 'supplier', count: '0' },
            { view: 'sample', count: '0' },
            { view: 'follow', count: '2' },
            { view: 'product_media', count: '2' },
            { view: 'mold_confirm', count: '3' },
            { view: 'remake', count: '1' },
            { view: 'done', count: '27' },
            { view: 'inbound', count: '26' },
            { view: 'returned', count: '1' },
            { view: 'void', count: '0' },
          ],
        }
      }
      if (sql.includes('AS "category:bulk"')) return { rows: [] }
      if (sql.includes('SELECT COUNT(*)::text AS all_count')) return { rows: [{ all_count: '105' }] }
      if (sql.includes('SELECT COUNT(*)::text AS count')) return { rows: [{ count: '1' }] }
      if (sql.includes('LIMIT') && sql.includes('FROM production_orders po')) {
        return {
          rows: [{
            id: 'production-1',
            feishu_record_id: 'rec-production-1',
            sku: 'TEST-PROD-02',
            payload_sku: null,
            quote_sku: null,
            business_requirements: '业务生产要求',
            follower_requirements: '跟单生产要求',
            requirements: '测试生产要求',
            quote_description: null,
            product_images: [],
            payload_order_type: ['样品'],
            list_payload: { style: '耳圈', material: 'S925' },
            create_method: 'manual',
            order_type: '样品',
            cad_result: null,
            sample_result: null,
            shipped: null,
            void_status: null,
            remake_result: null,
            workflow_status: '待提交CAD',
            labor_status: '老板审核',
            handler_union_id: null,
            handler_name: null,
            salesperson_union_id: null,
            salesperson_name: null,
            created_at: '2026-10-13T09:46:55.000Z',
            contract_status: null,
          }],
        }
      }
      return { rows: [] }
    },
  } as never

  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    pool,
  )
  const filters = encodeURIComponent(JSON.stringify([{ field: 'orderType', values: ['样品'] }]))
  const response = await app.inject({
    method: 'GET',
    url: `/api/production-workspace?view=all&page=2&pageSize=10&columnFilters=${filters}`,
    headers: { cookie: 'test_session=session-test' },
  })
  await app.close()

  assert.equal(response.statusCode, 200)
  const body = response.json() as { total: number; summary: Record<string, number>; records: unknown[] }
  assert.equal(body.total, 1)
  assert.equal(body.summary.all, 105)
  assert.equal(body.summary.assign, 4)
  assert.equal(body.summary.follow, 2)
  assert.equal(body.summary.product_return, undefined)
  assert.equal(body.summary.inbound, 26)
  assert.equal(body.summary.returned, 1)
  assert.equal(body.summary.product_media, 2)
  assert.equal(body.summary.mold_confirm, 3)
  assert.equal(body.summary.remake, 1)
  assert.equal(body.records.length, 1)
  const record = body.records[0] as { style?: string | null; material?: string | null; businessRequirements?: string; followerRequirements?: string; laborStatus?: string | null }
  assert.equal(record.style, '耳圈')
  assert.equal(record.material, 'S925')
  assert.equal(record.businessRequirements, '业务生产要求')
  assert.equal(record.followerRequirements, '跟单生产要求')
  assert.equal(record.laborStatus, '老板审核')

  const filteredTotal = captured.find((item) => item.sql.includes('SELECT COUNT(*)::text AS count'))
  assert.ok(filteredTotal)
  assert.match(filteredTotal.sql, /productionListOrderTypeSql|po\.order_type|po\.payload->'orderType'/)
  assert.doesNotMatch(filteredTotal.sql, /current_pq|LEFT JOIN users|LEFT JOIN quotes q/)

  const listSql = captured.find((item) => item.sql.includes('SELECT po.id, po.feishu_record_id'))?.sql
  assert.ok(listSql)
  assert.match(listSql, /related_quote_ambiguous/)
  assert.match(listSql, /UNION ALL/)
  assert.match(listSql, /production_order_id = po\.id/)
  assert.match(listSql, /production_record_id = po\.feishu_record_id/)
  assert.doesNotMatch(listSql, /\bpq\.production_order_id = po\.id\s+OR/)
  assert.match(listSql, /AS contract_previously_issued/)
  assert.match(listSql, /current_pq\.labor_status/)
  assert.match(listSql, /AS sku_source/)
  assert.match(listSql, /AS sync_status/)
  assert.match(listSql, /q\.payload #>> '\{fields,款式\}'/)
  assert.match(listSql, /q\.payload #>> '\{fields,材质\}'/)
  assert.doesNotMatch(listSql, /ORDER BY pq\.(?:created_at|updated_at) DESC/)
  const summarySql = captured.find((item) => item.sql.includes('AS "todo"'))!.sql
  assert.match(summarySql, /AS "mold_confirm"/)
  assert.match(summarySql, /NOT po\.is_voided AND NOT po\.is_pause_state AND po\.workflow_status = '待确认模具影像'/)
})

test('split cards apply the same predicate to list, total and select-all IDs', async () => {
  const captured: string[] = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      captured.push(sql)
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT COUNT(*)')) return { rows: [{ count: '0' }] }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    for (const view of ['assign', 'follow', 'product_media', 'mold_confirm', 'remake', 'inbound', 'returned', 'void'] as const) {
      captured.length = 0
      for (const suffix of ['', '&idsOnly=true']) {
        const response = await app.inject({ method: 'GET', url: `/api/production-workspace?view=${view}${suffix}`, headers: { cookie: 'test_session=session-test' } })
        assert.equal(response.statusCode, 200, response.body)
      }
      const listQuery = captured.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))
      assert.ok(listQuery?.includes(productionViewSql(view, 'po', true)), `${view}: ${listQuery}`)
    }
  } finally {
    await app.close()
  }
})

test('production SKU search uses the same SQL source as the displayed SKU', async () => {
  const captured: string[] = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      captured.push(sql)
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [] }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/production-workspace?query=QUOTE-SKU', headers: { cookie: 'test_session=session-test' } })
    assert.equal(response.statusCode, 200)
    const searchSql = captured.find((sql) => sql.includes('FROM production_orders po') && sql.includes("ILIKE $1 ESCAPE"))
    const listSql = captured.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))
    assert.ok(searchSql)
    assert.ok(listSql)
    assert.match(searchSql, /followerSku/)
    assert.match(searchSql, /po\.sku/)
    assert.match(searchSql, /mabangOrder/)
    assert.doesNotMatch(searchSql, /po\.id::text ILIKE/)
    assert.doesNotMatch(searchSql, /bri\.business_id LIKE/)
    assert.match(listSql, /LEFT JOIN business_record_ids production_business ON production_business\.module = 'production' AND production_business\.record_id = po\.id/)
    assert.doesNotMatch(listSql, /SELECT bri\.business_id FROM business_record_ids/)
    assert.ok(listSql.includes('po.sku, po.payload->>\'sku\' AS payload_sku'))
    assert.ok(listSql.includes('q.payload #>> \'{fields,SKU}\' AS quote_sku'))
    assert.ok(listSql.includes('AS business_sku'))
    assert.ok(listSql.includes('AS follower_sku'))
    captured.length = 0
    const byId = await app.inject({ method: 'GET', url: '/api/production-workspace?query=sc202611020001', headers: { cookie: 'test_session=session-test' } })
    assert.equal(byId.statusCode, 200)
    const idSql = captured.find((sql) => sql.includes('bri.business_id LIKE'))
    assert.ok(idSql)
  } finally {
    await app.close()
  }
})

test('production list masks follower SKU for sales before procurement export', async () => {
  let listSql = ''
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, user_id: 'sales-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [] }
      if (sql.includes('SELECT COUNT(*)::text AS count')) return { rows: [{ count: '1' }] }
      if (sql.includes('LIMIT') && sql.includes('FROM production_orders po')) {
        listSql = sql
        return { rows: [{
        id: 'production-sales-1', feishu_record_id: null, business_id: 'SC202610260001', sku: 'BIZ-1', business_sku: 'BIZ-1', follower_sku: '', follower_sku_present: true, payload_sku: null, quote_sku: null,
        requirements: null, quote_description: null, product_images: [], payload_order_type: ['样品'], payload_needs_cad_confirmation: null, create_method: 'manual', order_type: '样品', cad_result: null, sample_result: null, shipped: null, void_status: null, remake_result: null, workflow_status: '待提交CAD', handler_union_id: null, handler_name: null, salesperson_union_id: 'on_sales', salesperson_name: '业务员', quoter_union_id: null, quoter_name: null, purchaser_union_id: null, purchaser_name: null, supplier: null, created_at: '2026-10-26T00:00:00.000Z', contract_status: '未下发', related_quote_ambiguous: false, sync_status: null, sku_source: 'production_follower', sale_price: null, sale_currency: null, sale_exchange_rate: null, sale_exchange_rate_month: null, sale_price_rmb: null, list_payload: {},
        }] }
      }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/production-workspace?view=all', headers: { cookie: 'test_session=session-test' } })
    assert.equal(response.statusCode, 200)
    const record = response.json().records[0]
    assert.equal(record.sku, 'BIZ-1')
    assert.equal(record.businessSku, 'BIZ-1')
    assert.equal(record.followerSku, null)
    assert.equal(record.followerSkuHidden, true)
    assert.ok(listSql.includes(`${productionFollowerSkuPresentSql} AS follower_sku_present`))
    assert.ok(!response.body.includes('FOLLOW-1'))
  } finally {
    await app.close()
  }
})

test('production categories filter list and select-all while counts stay available', async () => {
  const captured: string[] = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      captured.push(sql)
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [] }
      if (sql.includes('AS "todo"')) return { rows: [
        { view: 'todo', count: '0' }, { view: 'assign', count: sql.includes("po.create_method = 'manual'") ? '1' : '4' },
        { view: 'cad_submit', count: '69' }, { view: 'cad', count: '1' }, { view: 'supplier', count: '0' },
        { view: 'sample', count: '0' }, { view: 'follow', count: '2' }, { view: 'product_media', count: '2' },
        { view: 'mold_media', count: '0' }, { view: 'remake', count: '1' }, { view: 'done', count: '27' },
        { view: 'void_pending', count: '0' }, { view: 'inbound', count: '26' }, { view: 'returned', count: '1' }, { view: 'void', count: '0' },
      ] }
      if (sql.includes('AS "category:bulk"')) return { rows: [
        { view: 'category:bulk', count: '11' }, { view: 'category:sample_order', count: '12' },
        { view: 'category:manual', count: '13' }, { view: 'category:system', count: '14' },
      ] }
      if (sql.includes('SELECT COUNT(*)::text AS all_count')) return { rows: [{ all_count: '105' }] }
      if (sql.includes('SELECT COUNT(*)::text AS count')) return { rows: [{ count: '0' }] }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    for (const [index, suffix] of ['', '&idsOnly=true'].entries()) {
      captured.length = 0
      const response = await app.inject({ method: 'GET', url: `/api/production-workspace?view=assign&category=manual${suffix}`, headers: { cookie: 'test_session=session-test' } })
      assert.equal(response.statusCode, 200, response.body)
      const productionQueries = captured.filter((sql) => sql.includes('FROM production_orders po'))
      assert.ok(productionQueries.length >= 1, captured.join('\n---\n'))
      if (index === 0) {
        const listQuery = productionQueries.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))
        const statusSummary = captured.find((sql) => sql.includes('AS "todo"'))
        const categorySummary = captured.find((sql) => sql.includes('AS "category:bulk"'))
        const allSummary = captured.find((sql) => sql.includes('SELECT COUNT(*)::text AS all_count'))
        assert.ok(listQuery)
        assert.match(listQuery, /po\.create_method = 'manual'/)
        assert.ok(statusSummary)
        assert.ok(categorySummary)
        assert.ok(allSummary)
        assert.match(statusSummary, /po\.create_method = 'manual'/)
        assert.doesNotMatch(categorySummary.slice(categorySummary.lastIndexOf('WHERE') + 5), /po\.create_method = 'manual'/)
        assert.doesNotMatch(allSummary, /po\.create_method = 'manual'/)
        const body = response.json()
        assert.deepEqual(body.summary, {
          all: 105, todo: 0, assign: 1, cad_submit: 69, cad: 1, supplier: 0, sample: 0, follow: 2,
          product_media: 2, mold_media: 0, mold_confirm: 0, remake: 1, pause_pending: 0, paused: 0, resume_pending: 0, void_pending: 0, done: 27, inbound: 26, closed: 0, close_pending: 0,
          returned: 1, void: 0,
        })
        assert.deepEqual(body.categories, { bulk: 11, sample_order: 12, bead: 0, manual: 13, system: 14 })
      }
    }
    const summaries: Array<{ all: number; assign: number; categories: Record<string, number> }> = []
    for (const suffix of ['?view=all', '?view=assign', '?view=done&category=system']) {
      captured.length = 0
      const response = await app.inject({ method: 'GET', url: `/api/production-workspace${suffix}`, headers: { cookie: 'test_session=session-test' } })
      assert.equal(response.statusCode, 200, response.body)
      const body = response.json()
      summaries.push({ all: body.summary.all, assign: body.summary.assign, categories: body.categories })
    }
    const baselineSummary = summaries[0]
    assert.deepEqual(summaries[1], baselineSummary)
    assert.deepEqual(summaries[2], baselineSummary)
    const invalid = await app.inject({ method: 'GET', url: '/api/production-workspace?category=unknown', headers: { cookie: 'test_session=session-test' } })
    assert.equal(invalid.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('production todo view applies the current role task predicate to list and idsOnly', async () => {
  const captured: string[] = []
  let role = 'sales'
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      captured.push(sql)
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, user_id: 'sales-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [] }
      if (sql.includes('SELECT COUNT(*)')) return { rows: [{ count: '0' }] }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    for (role of ['sales', 'order_follower']) {
      for (const suffix of ['', '&idsOnly=true']) {
        captured.length = 0
        const response = await app.inject({ method: 'GET', url: `/api/production-workspace?view=todo${suffix}`, headers: { cookie: 'test_session=session-test' } })
        assert.equal(response.statusCode, 200, response.body)
        const taskQueries = captured.filter((sql) => sql.includes('FROM production_orders po') && (
          sql.includes('AS "todo"') || sql.includes('SELECT po.id, po.feishu_record_id') || /SELECT COUNT\(\*\)::text AS (?:count|total)\b/.test(sql)
        ))
        assert.ok(taskQueries.length > 0)
        for (const sql of taskQueries) {
          const statuses = sql.match(/END IN \(([^)]+)\)/)?.[1]
          assert.ok(statuses, `${role}: missing task predicate`)
          assert.match(statuses, role === 'sales' ? /'待确认模具影像'/ : /'待提交模具影像'/)
          assert.doesNotMatch(statuses, role === 'sales' ? /'待提交模具影像'/ : /'待确认模具影像'/)
        }
      }
    }
  } finally {
    await app.close()
  }
})

test('dual-role todo binds task ownership independently for list totals selection and summary', async () => {
  const captured: Array<{ sql: string; params: unknown[] }> = []
  const pool = { query: async (sql: string, params: unknown[] = []) => {
    captured.push({ sql, params })
    assertSqlBindCount(sql, params)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_dual', name: '业务兼跟单', user_id: 'dual-id', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }, { code: 'order_follower' }] }
    if (sql.includes('SELECT COUNT(*)::text AS total')) return { rows: [{ total: '1' }] }
    if (sql.includes('AS selection_cursor')) return { rows: [{ id: '00000000-0000-4000-8000-000000000001', selection_cursor: '00000000-0000-4000-8000-000000000001' }] }
    return { rows: [] }
  } } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const filters = encodeURIComponent(JSON.stringify([{ field: 'orderType', values: ['大货'] }]))
  try {
    for (const view of ['todo', 'all', 'mold_confirm']) {
      for (const suffix of ['', '&idsOnly=true']) {
        captured.length = 0
        const response = await app.inject({
          method: 'GET',
          url: `/api/production-workspace?view=${view}&category=manual&query=MB-001&columnFilters=${filters}${suffix}`,
          headers: { cookie: 'test_session=session-test' },
        })
        assert.equal(response.statusCode, 200, response.body)
        const productionQueries = captured.filter(({ sql }) => sql.includes('FROM production_orders po'))
        assert.ok(productionQueries.length > 0)
        for (const { sql, params } of productionQueries) {
          assert.deepEqual(params.slice(0, 2), ['on_dual', 'on_dual'])
          assert.match(sql, /\$2::text IS NOT NULL/)
        }
        const todoQueries = productionQueries.filter(({ sql }) => sql.includes('AS "todo"')
          || view === 'todo' && /SELECT po\.id, po\.feishu_record_id|AS selection_cursor|SELECT COUNT\(\*\)::text AS (?:count|total)\b/.test(sql))
        if (view === 'todo' || !suffix) assert.ok(todoQueries.length > 0)
        for (const { sql } of todoQueries) {
          // Visibility alone uses an OR for either relationship. Each task branch must
          // additionally bind its own business or follower owner to the second parameter.
          assert.match(sql, /po\.salesperson_union_id = \$2/)
          assert.match(sql, /COALESCE\(po\.handler_union_id,\s*NULLIF\(po\.payload->>'handlerId', ''\)\) = \$2/)
          assert.match(sql, /'待确认模具影像'/)
          assert.match(sql, /'待提交模具影像'/)
        }
      }
    }
  } finally { await app.close() }
})
