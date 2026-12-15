import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { QUOTE_SEARCH_SCOPES } from '../../shared/workspace-search.js'
import { buildApp } from './app.js'

function assertSqlBindCount(sql: string, params?: unknown[]) {
  const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
  const required = indexes.length ? Math.max(...indexes) : 0
  const supplied = params?.length ?? 0
  assert.equal(new Set(indexes).size, required, 'SQL parameter numbers must not have gaps')
  if (supplied === required) return
  throw Object.assign(
    new Error(`bind message supplies ${supplied} parameters, but prepared statement "" requires ${required}`),
    { code: '08P01' },
  )
}

const defaultQuoteListRow = {
  id: '29cc100f-c996-42a6-bd55-d669549e7a62',
  created_at: new Date('2026-09-17T07:23:56.043Z'),
  status: 'business_confirmation',
  payload: { fields: {} },
  updated_at: new Date('2026-09-17T07:23:56.043Z'),
  owner_id: 'user-id',
  feishu_record_id: 'rec-1',
  final_amount: null,
  calculation_inputs: { ruleVersion: 'metal-value-v2', result: 0, inputs: { material: 'S925', fields: {}, rows: [] } },
}

async function captureQuoteList(url: string, listRow: Record<string, unknown> = defaultQuoteListRow, roles = ['sales']) {
  const captured: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      captured.push({ sql, params })
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_user', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      }
      if (sql.includes('FROM role_assignments')) return { rows: roles.map((code) => ({ code })) }
      if (sql.includes('WITH scoped_quotes')) {
        return { rows: [{ all: '25', status_counts: { business_confirmation: '15', quote_review: '10' } }] }
      }
      if (sql.includes('COUNT(*)')) return { rows: [{ total: '25' }] }
      if (sql.includes('ORDER BY') && sql.includes('FROM quotes q') && sql.includes('LIMIT')) {
        return { rows: [listRow] }
      }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    pool,
  )
  const response = await app.inject({
    method: 'GET',
    url,
    headers: { cookie: 'test_session=session-test' },
  })
  await app.close()
  const list = captured.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET') && item.sql.includes('FROM quotes q'))
  const count = captured.find((item) => item.sql.includes('COUNT(*)::text AS total FROM quotes q'))
  return { response, list, count, captured }
}

test('quote list binds only parameters used by each search scope with default sorting', async () => {
  for (const { value: scope } of QUOTE_SEARCH_SCOPES) {
    const { response, list } = await captureQuoteList(`/api/quotes?page=1&pageSize=10&query=MOC-&status=all&searchScope=${scope}`)
    assert.equal(response.statusCode, 200, scope)
    assert.ok(list && list.params?.includes('%moc-%'), scope)
    if (scope === 'description') assert.doesNotMatch(list.sql, /AS search_rank/)
    if (scope === 'customer') assert.match(list.sql, /客户名称.*THEN 0 WHEN .*客户名称.*THEN 1 ELSE 2 END/)
  }
})

test('quote list accepts larger page sizes without silently clipping at 100', async () => {
  for (const pageSize of [100, 200, 500]) {
    const { response, list } = await captureQuoteList(`/api/quotes?page=2&pageSize=${pageSize}`)
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().pageSize, pageSize)
    assert.deepEqual(list?.params?.slice(-2), [pageSize, pageSize])
  }
})

test('design view filters the assigned salesperson identity before pagination, count and selection', async () => {
  const all = await captureQuoteList('/api/quotes?status=all&page=2&pageSize=10&query=戒指')
  const design = await captureQuoteList('/api/quotes?status=design&page=2&pageSize=10&query=戒指')
  assert.equal(design.response.statusCode, 200)
  assert.notEqual(design.count?.sql, all.count?.sql)
  for (const sql of [design.list?.sql, design.count?.sql]) {
    assert.match(sql ?? '', /design_salesperson\.feishu_union_id = CASE/)
    assert.match(sql ?? '', /design_salesperson\.is_active = true/)
    assert.match(sql ?? '', /design_role\.code = 'design_dev'/)
    assert.match(sql ?? '', /design_assignment\.is_active = true/)
  }
  assert.deepEqual(design.list?.params, all.list?.params)
  assert.deepEqual(design.response.json().summary, all.response.json().summary)
  assert.match(design.list?.sql ?? '', /ORDER BY \(CASE WHEN .* END\) ASC, \(q\.status <> 'quote_review' OR q\.urgent_at IS NULL\) ASC, quote_position\.position DESC/)
  assert.match(design.list?.sql ?? '', /ORDER BY q\.search_rank ASC, \(q\.status <> 'quote_review' OR q\.urgent_at IS NULL\) ASC, q\.list_position DESC/)
  const selection = await captureQuoteList('/api/quotes?status=design&idsOnly=true')
  assert.match(selection.captured.find(item => item.sql.includes('AS record_id'))?.sql ?? selection.captured.map(item => item.sql).join('\n'), /design_role\.code = 'design_dev'/)
  const summary = design.captured.find(item => item.sql.includes('WITH scoped_quotes'))
  assert.match(summary?.sql ?? '', /AS design/)
  assert.match(summary?.sql ?? '', /design_role\.code = 'design_dev'/)
})

test('all view restores creation and submission ordering according to the current role', async () => {
  for (const roles of [['sales'], ['quoter'], ['sales', 'quoter'], ['super_admin']]) {
    const { response, list } = await captureQuoteList('/api/quotes?status=all', defaultQuoteListRow, roles)
    assert.equal(response.statusCode, 200)
    const sql = list?.sql ?? ''
    assert.match(sql, /CASE WHEN q\.status = 'quote_review' THEN q\.urgent_at END DESC NULLS LAST/)
    if (roles.includes('quoter')) {
      assert.match(sql, /q\.review_submitted_at DESC NULLS LAST, q\.created_at DESC, q\.id DESC/)
    } else {
      assert.match(sql, /q\.created_at, COALESCE\(q\.upload_batch_id/)
      assert.match(sql, /COALESCE\(-q\.upload_seq, -2147483648\)/)
    }
  }
})

test('manual sorting overrides both views and unknown view names remain rejected', async () => {
  for (const status of ['all', 'design']) {
    const { response, list } = await captureQuoteList(`/api/quotes?status=${status}&sortField=customer&sortDirection=asc`)
    assert.equal(response.statusCode, 200)
    assert.match(list?.sql ?? '', /ORDER BY COALESCE\(q\.payload #>> '\{fields,客户名称\}', ''\) ASC NULLS LAST, quote_position\.position DESC/)
  }
  assert.equal((await captureQuoteList('/api/quotes?status=unknown')).response.statusCode, 400)
})

test('quote list reuses unpaginated counts for all and ordinary statuses and ignores legacy cursor coordinates', async () => {
  const { response, list, count } = await captureQuoteList(
    '/api/quotes?page=4&pageSize=10&status=业务确认&afterCreatedAt=2026-09-17T07:23:56.043Z&afterId=29cc100f-c996-42a6-bd55-d669549e7a62&afterBatchId=33333333-3333-4333-8333-333333333333&afterSeq=8',
  )
  assert.equal(response.statusCode, 200)
  assert.equal(count, undefined)
  assert.deepEqual(list?.params, ['user-id', 'on_user', 'business_confirmation', 'on_user', 10, 30])
  assert.equal(response.json().total, 15)
  assert.equal(response.json().nextCursor, null)
  const all = await captureQuoteList('/api/quotes?status=all&page=2')
  assert.equal(all.count, undefined)
  assert.equal(all.response.json().total, 25)
  const empty = await captureQuoteList('/api/quotes?status=审核通过&page=2')
  assert.equal(empty.count, undefined)
  assert.equal(empty.response.json().total, 0)
})

test('quote list paginates quotes before joining users and skips unused people/facets', async () => {
  const { response, list, captured } = await captureQuoteList('/api/quotes?page=1&pageSize=10&status=all')
  assert.equal(response.statusCode, 200)
  const sql = list?.sql ?? ''
  const innerLimit = sql.search(/FROM quotes q[\s\S]*LIMIT \$\d+ OFFSET \$\d+/)
  const usersJoin = sql.search(/LEFT JOIN users salesperson_user ON salesperson_user\.feishu_union_id/)
  assert.ok(innerLimit >= 0, 'list SQL should page quotes in a subquery')
  assert.ok(usersJoin > innerLimit, 'users join must run after LIMIT')
  const businessJoin = sql.search(/LEFT JOIN business_record_ids quote_business/)
  assert.ok(businessJoin > innerLimit, 'business id join must run after LIMIT')
  assert.equal(sql.slice(0, innerLimit).includes('business_record_ids'), false)
  assert.equal(sql.includes('OR u.name'), false)
  assert.equal(sql.includes('LEFT JOIN LATERAL'), true)
  assert.match(sql, /quote\.submit_review/)
  assert.match(sql, /quote\.return/)
  assert.match(sql, /submitted_by_name/)
  assert.match(sql, /submitted_by_union_id/)
  assert.match(sql, /submitted_by_avatar_url/)
  assert.match(sql, /submit_review_at/)
  assert.match(sql, /returned_by_name/)
  assert.match(sql, /returned_by_union_id/)
  assert.match(sql, /returned_by_avatar_url/)
  assert.match(sql, /approved_by_name/)
  assert.match(sql, /approved_by_union_id/)
  assert.match(sql, /approved_by_avatar_url/)
  assert.equal(captured.some((item) => item.sql.includes('facet.kind')), false)
  assert.equal(captured.some((item) => /ORDER BY name\s*$/m.test(item.sql)), false)
  const body = response.json() as { facets?: unknown; quotes?: unknown[] }
  assert.equal(body.facets, undefined)
  assert.equal(body.quotes?.length, 1)
})

test('quote list uses fixed order-status filter options instead of DISTINCT', async () => {
  const { response, captured } = await captureQuoteList('/api/quotes?page=1&pageSize=10&status=all')
  assert.equal(response.statusCode, 200)
  assert.equal(captured.some((item) => item.sql.includes('SELECT DISTINCT COALESCE') && item.sql.includes('关联报价ID')), false)
  const body = response.json() as { columnFilterFields?: Array<{ field: string; options?: string[] }> }
  assert.deepEqual(
    body.columnFilterFields?.find((field) => field.field === 'orderStatus')?.options,
    ['未下生产单', '未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '工费报价处理中', '工费待审核', '工费审核通过', '工费退回报价', '工费退回跟单', '已下生产单'],
  )
})

test('quote status views filter recognition, legacy imports, supplier dispatch, and production orders', async () => {
  const cases = [
    ['recognizing', /识别状态.*识别中/],
    ['legacy_import', /旧系统ID/],
    ['sent', /pq\.contract_status/],
    ['production_ordered', /production_orders po/],
  ] as const
  for (const [view, expected] of cases) {
    const { response, list } = await captureQuoteList(`/api/quotes?page=1&pageSize=10&status=${view}`)
    assert.equal(response.statusCode, 200, `${view} view should be accepted`)
    assert.match(list?.sql ?? '', expected)
  }
})

test('quote list does not resolve pricing from detail sets when calculation is missing', async () => {
  const { response, captured } = await captureQuoteList(
    '/api/quotes?page=1&pageSize=10&status=all',
    { ...defaultQuoteListRow, calculation_inputs: null },
  )
  assert.equal(response.statusCode, 200)
  assert.equal(captured.some((item) => item.sql.includes('quote_detail_sets')), false)
  const body = response.json() as { quotes?: Array<{ localId?: string }> }
  assert.equal(body.quotes?.length, 1)
  assert.equal(body.quotes?.[0]?.localId, defaultQuoteListRow.id)
})
