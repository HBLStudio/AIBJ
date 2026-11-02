import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

function assertSqlBindCount(sql: string, params?: unknown[]) {
  const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
  const required = indexes.length ? Math.max(...indexes) : 0
  const supplied = params?.length ?? 0
  if (supplied === required) return
  throw Object.assign(
    new Error(`bind message supplies ${supplied} parameters, but prepared statement "" requires ${required}`),
    { code: '08P01' },
  )
}

async function injectQuoteListPage(role: string) {
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_user', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
      if (sql.includes('COUNT(*)')) return { rows: [{ total: '0' }] }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    pool,
  )
  const response = await app.inject({
    method: 'GET',
    url: '/api/quotes?page=4&pageSize=10&query=&status=业务确认&afterCreatedAt=2026-09-17T07:23:56.043Z&afterId=29cc100f-c996-42a6-bd55-d669549e7a62',
    headers: { cookie: 'test_session=session-test' },
  })
  await app.close()
  return response
}

test('quote list keyset page does not bind cursor params onto COUNT', async () => {
  const admin = await injectQuoteListPage('super_admin')
  assert.equal(admin.statusCode, 200)
  assert.equal((admin.json() as { quotes?: unknown[] }).quotes?.length, 0)
  const sales = await injectQuoteListPage('sales')
  assert.equal(sales.statusCode, 200)
})

const defaultQuoteListRow = {
  id: '29cc100f-c996-42a6-bd55-d669549e7a62',
  created_at: new Date('2026-09-17T07:23:56.043Z'),
  upload_batch_id: '33333333-3333-4333-8333-333333333333',
  upload_seq: 8,
  status: 'business_confirmation',
  payload: { fields: {} },
  updated_at: new Date('2026-09-17T07:23:56.043Z'),
  owner_id: 'user-id',
  feishu_record_id: 'rec-1',
  final_amount: null,
  calculation_inputs: { ruleVersion: 'metal-value-v2', result: 0, inputs: { material: 'S925', fields: {}, rows: [] } },
}

async function captureQuoteList(url: string, listRow: Record<string, unknown> = defaultQuoteListRow, role = 'sales') {
  const captured: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      captured.push({ sql, params })
      assertSqlBindCount(sql, params)
      if (sql.includes('FROM auth_sessions')) {
        return { rows: [{ union_id: 'on_user', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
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

test('legacy two-field cursor uses OFFSET so old clients do not skip a same-second batch', async () => {
  const { response, list, count } = await captureQuoteList(
    '/api/quotes?page=4&pageSize=10&query=&status=all&afterCreatedAt=2026-09-17T07:23:56.043Z&afterId=29cc100f-c996-42a6-bd55-d669549e7a62',
  )
  assert.equal(response.statusCode, 200)
  assert.equal(list?.params?.at(-1), 30)
  assert.equal(list?.sql.includes('upload_seq'), true)
  assert.equal(list?.sql.includes(' < ('), false)
  assert.equal(count?.params?.includes('2026-09-17T07:23:56.043Z'), false)
})

test('upload-queue keyset keeps confirmation order and does not bind onto COUNT', async () => {
  const { response, list, count } = await captureQuoteList(
    '/api/quotes?page=2&pageSize=1&query=&status=业务确认&afterCreatedAt=2026-09-17T07:23:56.043Z&afterId=29cc100f-c996-42a6-bd55-d669549e7a62&afterBatchId=33333333-3333-4333-8333-333333333333&afterSeq=8',
  )
  assert.equal(response.statusCode, 200)
  assert.equal(list?.params?.at(-1), 0)
  assert.equal(list?.sql.includes(' < ('), true)
  assert.equal(list?.params?.includes('33333333-3333-4333-8333-333333333333'), true)
  assert.equal(list?.params?.includes(8), true)
  assert.equal(count?.params?.includes('33333333-3333-4333-8333-333333333333'), false)
  assert.equal(count?.params?.includes(8), false)
  const body = response.json() as { nextCursor?: { afterBatchId?: string | null; afterSeq?: number | null } }
  assert.equal(body.nextCursor?.afterBatchId, '33333333-3333-4333-8333-333333333333')
  assert.equal(body.nextCursor?.afterSeq, 8)
})

test('quote list nextCursor keeps microsecond created_at_cursor', async () => {
  const { response } = await captureQuoteList(
    '/api/quotes?page=1&pageSize=1&query=&status=业务确认',
    { ...defaultQuoteListRow, created_at_cursor: '2026-09-23T07:42:03.627750Z' },
  )
  assert.equal(response.statusCode, 200)
  const body = response.json() as { nextCursor?: { afterCreatedAt?: string; afterSeq?: number | null } }
  assert.equal(body.nextCursor?.afterCreatedAt, '2026-09-23T07:42:03.627750Z')
  assert.equal(body.nextCursor?.afterSeq, 8)
})

test('quote list paginates quotes before joining users and skips unused people/facets', async () => {
  const { response, list, captured } = await captureQuoteList('/api/quotes?page=1&pageSize=10&status=all')
  assert.equal(response.statusCode, 200)
  const sql = list?.sql ?? ''
  const innerLimit = sql.search(/FROM quotes q[\s\S]*LIMIT \$\d+ OFFSET \$\d+/)
  const usersJoin = sql.search(/LEFT JOIN users salesperson_user ON salesperson_user\.feishu_union_id/)
  assert.ok(innerLimit >= 0, 'list SQL should page quotes in a subquery')
  assert.match(sql, /created_at_cursor/)
  assert.match(sql, /to_char\(q\.created_at AT TIME ZONE 'UTC'/)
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

test('quoter default list orders by review_submitted_at and ignores created_at keyset', async () => {
  const { response, list } = await captureQuoteList(
    '/api/quotes?page=2&pageSize=10&query=&status=all&afterCreatedAt=2026-09-17T07:23:56.043Z&afterId=29cc100f-c996-42a6-bd55-d669549e7a62&afterBatchId=33333333-3333-4333-8333-333333333333&afterSeq=8',
    defaultQuoteListRow,
    'quoter',
  )
  assert.equal(response.statusCode, 200)
  assert.match(list?.sql ?? '', /\(q\.urgent_at IS NULL\) ASC, q\.urgent_at DESC/)
  assert.match(list?.sql ?? '', /q\.review_submitted_at DESC NULLS LAST/)
  assert.equal(list?.sql.includes(' < ('), false)
  assert.equal(list?.params?.at(-1), 10)
  const body = response.json() as { nextCursor?: unknown }
  assert.equal(body.nextCursor, null)
})

test('sales default list keeps created_at order and does not sort by review_submitted_at', async () => {
  const { response, list } = await captureQuoteList('/api/quotes?page=1&pageSize=10&status=all')
  assert.equal(response.statusCode, 200)
  assert.match(list?.sql ?? '', /\(q\.urgent_at IS NULL\) ASC, q\.urgent_at DESC/)
  assert.match(list?.sql ?? '', /q\.created_at/)
  assert.equal(/q\.review_submitted_at DESC NULLS LAST/.test(list?.sql ?? ''), false)
})

test('sales 报价审核 default pins urgent and ignores created_at keyset', async () => {
  const { response, list } = await captureQuoteList(
    '/api/quotes?page=2&pageSize=10&status=报价审核&afterCreatedAt=2026-09-17T07:23:56.043Z&afterId=29cc100f-c996-42a6-bd55-d669549e7a62&afterBatchId=33333333-3333-4333-8333-333333333333&afterSeq=8',
  )
  assert.equal(response.statusCode, 200)
  assert.match(list?.sql ?? '', /\(q\.urgent_at IS NULL\) ASC, q\.urgent_at DESC/)
  assert.equal(list?.sql.includes(' < ('), false)
  assert.equal(list?.params?.at(-1), 10)
  const body = response.json() as { nextCursor?: unknown }
  assert.equal(body.nextCursor, null)
})

test('sales 业务确认 default keeps created_at keyset and does not pin urgent', async () => {
  const { response, list } = await captureQuoteList(
    '/api/quotes?page=2&pageSize=10&status=业务确认&afterCreatedAt=2026-09-17T07:23:56.043Z&afterId=29cc100f-c996-42a6-bd55-d669549e7a62&afterBatchId=33333333-3333-4333-8333-333333333333&afterSeq=8',
  )
  assert.equal(response.statusCode, 200)
  assert.equal(/\(q\.urgent_at IS NULL\) ASC/.test(list?.sql ?? ''), false)
  assert.equal(list?.sql.includes(' < ('), true)
})

test('quote list uses fixed order-status filter options instead of DISTINCT', async () => {
  const { response, captured } = await captureQuoteList('/api/quotes?page=1&pageSize=10&status=all')
  assert.equal(response.statusCode, 200)
  assert.equal(captured.some((item) => item.sql.includes('SELECT DISTINCT COALESCE') && item.sql.includes('关联报价ID')), false)
  const body = response.json() as { columnFilterFields?: Array<{ field: string; options?: string[] }> }
  assert.deepEqual(
    body.columnFilterFields?.find((field) => field.field === 'orderStatus')?.options,
    ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '工费报价处理中', '工费待审核', '工费审核通过', '工费退回报价', '工费退回跟单', '已下生产单'],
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
