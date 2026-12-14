import assert from 'node:assert/strict'
import test from 'node:test'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { loadQuoteSsePayload } from './quote-sse.js'

const connectionString = process.env.TEST_DATABASE_URL
const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const adminScope = { userId: id(100), unionId: 'on_status_test', isSuperAdmin: true, hasSalesRole: false, hasQuoterRole: false }
type Row = { localId: string; orderStatus: string | null; hasProductionOrder?: boolean }
type List = { quotes: Row[]; total: number; summary: { all: number; sent: number; productionOrdered: number } }

test('quote status list, filters and live events agree on isolated PostgreSQL', { skip: !connectionString }, async (t) => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && /test/i.test(decodeURIComponent(target.pathname)))
  const client = new Client({ connectionString, statement_timeout: 10_000 })
  await client.connect()
  t.after(() => client.end())
  await client.query(`SET search_path TO pg_temp;
    CREATE TEMP TABLE quotes (
      id uuid PRIMARY KEY, owner_id uuid, feishu_record_id text, status text NOT NULL, version integer,
      payload jsonb, deleted_at timestamptz, created_at timestamptz, updated_at timestamptz,
      review_submitted_at timestamptz, urgent_at timestamptz, upload_batch_id uuid, upload_seq int, final_amount numeric
    );
    CREATE TEMP TABLE quote_list_positions (quote_id uuid PRIMARY KEY REFERENCES quotes, position bigint UNIQUE NOT NULL);
    CREATE TEMP TABLE quote_quoter_access (quote_id uuid, quoter_union_id text, can_write boolean);
    CREATE TEMP TABLE business_record_ids (module text, record_id uuid, business_id text UNIQUE, PRIMARY KEY (module, record_id));
    CREATE TEMP TABLE users (id uuid, feishu_union_id text, name text, avatar_url text, is_active bool);
    CREATE TEMP TABLE roles (id uuid, code text);
    CREATE TEMP TABLE role_assignments (user_id uuid, role_id uuid, is_active bool);
    CREATE TEMP TABLE audit_logs (id uuid, actor_id uuid, entity_type text, entity_id uuid, action text, created_at timestamptz, before_value jsonb);
    CREATE TEMP TABLE quote_calculations (id uuid, quote_id uuid, version integer, created_at timestamptz, inputs jsonb, result_amount numeric);
    CREATE TEMP TABLE quote_recognition_views (quote_id uuid, viewer_union_id text, viewed_at timestamptz);
    CREATE TEMP TABLE production_orders (id uuid, quote_id uuid, feishu_record_id text, deleted_at timestamptz);
    CREATE TEMP TABLE production_quotes (id uuid, production_record_id text, production_order_id uuid,
      contract_status text, labor_status text, deleted_at timestamptz, updated_at timestamptz, payload jsonb)
  `)
  let roles = ['super_admin']
  let failExtras = false
  let queryTail = Promise.resolve()
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: adminScope.unionId, user_id: adminScope.userId, name: '状态测试', avatar_url: null, acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: roles.map(code => ({ code })) }
      if (failExtras && sql.includes('FROM (SELECT $1::uuid')) throw new Error('test_extras_unavailable')
      const query = queryTail.then(() => client.query(sql, values))
      queryTail = query.then(() => undefined, () => undefined)
      return query
    },
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  t.after(() => app.close())

  for (const number of [1, 2, 3, 4]) {
    await client.query(`INSERT INTO quotes (id, owner_id, feishu_record_id, status, version, payload, created_at, updated_at)
      VALUES ($1, $2, $3, 'approved', 1, $4, '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z')`,
    [id(number), number === 2 ? id(101) : adminScope.userId, `rec-status-${number}`, { fields: {
      SKU: `STATUS-${number}`,
      业务员: [{ union_id: number === 4 ? 'on_other_salesperson' : 'on_design_salesperson', name: number === 4 ? '其他业务员' : '设计业务员' }],
    } }])
    await client.query('INSERT INTO quote_list_positions VALUES ($1, $2)', [id(number), number])
    await client.query("INSERT INTO business_record_ids VALUES ('quotation', $1, $2)", [id(number), `BJ20261110${String(number).padStart(4, '0')}`])
  }
  for (const number of [1, 3]) await client.query('INSERT INTO production_orders VALUES ($1, $2, $3, NULL)', [id(10 + number), id(number), `rec-production-${number}`])
  await client.query(`INSERT INTO production_quotes (id, production_order_id, contract_status, labor_status, updated_at, payload)
    VALUES ($1, $2, '已下发', '审核通过', '2026-11-10T00:00:00Z', '{}'),
           ($3, NULL, '已下发', '审核通过', '2026-11-10T00:00:00Z', $4)`,
  [id(21), id(11), id(22), { fields: { 关联报价ID: 'rec-status-2' } }])
  await client.query("INSERT INTO users VALUES ($1, 'on_design_salesperson', '设计业务员', NULL, true)", [id(500)])
  await client.query("INSERT INTO roles VALUES ($1, 'design_dev')", [id(501)])
  await client.query('INSERT INTO role_assignments VALUES ($1, $2, true)', [id(500), id(501)])
  const beforeQuotes = (await client.query('SELECT * FROM quotes ORDER BY id')).rows

  async function list(params: Record<string, string> = {}) {
    const response = await app.inject({ method: 'GET', url: `/api/quotes?${new URLSearchParams(params)}`, headers: { cookie: 'test_session=status-test' } })
    assert.equal(response.statusCode, 200, response.body)
    return response.json<List>()
  }
  const filter = (label: string) => ({ columnFilters: JSON.stringify([{ field: 'orderStatus', values: [label] }]) })
  const event = () => loadQuoteSsePayload(pool, adminScope, { localId: id(1), recordId: 'rec-status-1', action: 'updated' })
  const smallRows = (rows: Row[]) => rows.map(row => [row.localId, row.orderStatus, row.hasProductionOrder])

  await t.test('list and live row expose an issued contract and independent production membership', async () => {
    const body = await list()
    assert.deepEqual(smallRows(body.quotes), [
      [id(4), '未下生产单', false], [id(3), '已下生产单', true],
      [id(2), '已下发供应商', false], [id(1), '已下发供应商', true],
    ])
    assert.equal(body.summary.sent, 2)
    assert.equal(body.summary.productionOrdered, 2)
    const live = await event()
    assert.equal(live?.quote?.orderStatus, '已下发供应商')
    assert.equal(live?.quote?.hasProductionOrder, true)
  })

  await t.test('column filters and export selection include issued rows while production category overlaps', async () => {
    const unordered = await list(filter('未下生产单'))
    assert.deepEqual(unordered.quotes.map(row => row.localId), [id(4)])
    assert.equal(unordered.summary.productionOrdered, 0)
    assert.equal(unordered.summary.sent, 0)
    assert.deepEqual((await list(filter('未下发供应商'))).quotes, [])
    const live = await loadQuoteSsePayload(pool, adminScope, { localId: id(4), action: 'updated' })
    assert.equal(live?.quote?.orderStatus, '未下生产单')
    assert.equal(live?.quote?.hasProductionOrder, false)
    const unorderedSelection = await app.inject({ url: `/api/quotes?${new URLSearchParams({ ...filter('未下生产单'), idsOnly: 'true' })}`, headers: { cookie: 'test_session=status-test' } })
    assert.equal(unorderedSelection.statusCode, 200)
    assert.deepEqual(unorderedSelection.json().ids, ['rec-status-4'])
    assert.deepEqual((await list(filter('已下发供应商'))).quotes.map(row => row.localId), [id(2), id(1)])
    assert.deepEqual((await list(filter('已下生产单'))).quotes.map(row => row.localId), [id(3)])
    assert.deepEqual((await list({ status: 'production_ordered' })).quotes.map(row => row.localId), [id(3), id(1)])
    assert.deepEqual((await list({ status: 'sent' })).quotes.map(row => row.localId), [id(2), id(1)])
    const response = await app.inject({ method: 'GET', url: `/api/quotes?${new URLSearchParams({ ...filter('已下发供应商'), idsOnly: 'true' })}`, headers: { cookie: 'test_session=status-test' } })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().ids, ['rec-status-1', 'rec-status-2'])
  })

  await t.test('status sorting and paging retain every eligible row exactly once', async () => {
    const all = (await list({ sortField: 'orderStatus', sortDirection: 'asc' })).quotes.map(row => row.localId)
    const expected = (await client.query(`SELECT id FROM (VALUES
      ($1::uuid, '已下发供应商', 1), ($2::uuid, '已下发供应商', 2),
      ($3::uuid, '已下生产单', 3), ($4::uuid, '未下生产单', 4)
    ) expected(id, label, position) ORDER BY label, position DESC`, [id(1), id(2), id(3), id(4)])).rows.map(row => row.id)
    assert.deepEqual(all, expected)
    const pages: string[] = []
    for (const page of ['1', '2']) pages.push(...(await list({ sortField: 'orderStatus', sortDirection: 'asc', page, pageSize: '2' })).quotes.map(row => row.localId))
    assert.deepEqual(pages, expected)
  })

  await t.test('design date, salesperson and multiple order-status filters agree across pages, counts and selection', async () => {
    const params = {
      status: 'design', sortField: 'orderStatus', sortDirection: 'asc',
      columnFilters: JSON.stringify([
        { field: 'submittedAt', operator: 'between', values: ['2026-11-09', '2026-11-11'] },
        { field: 'salesperson', values: ['设计业务员'] },
        { field: 'orderStatus', values: ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '工费报价处理中', '工费待审核', '工费审核通过', '工费退回报价', '工费退回跟单'] },
      ]),
    }
    const body = await list(params)
    assert.equal(body.total, 2)
    assert.equal(body.summary.all, 2)
    assert.deepEqual(body.quotes.map(row => row.localId), [id(2), id(1)])
    const pages = []
    for (const page of ['1', '2']) {
      const current = await list({ ...params, page, pageSize: '1' })
      assert.equal(current.total, 2)
      pages.push(...current.quotes.map(row => row.localId))
    }
    assert.deepEqual(pages, [id(2), id(1)])
    const selection = await app.inject({ method: 'GET', url: `/api/quotes?${new URLSearchParams({ ...params, idsOnly: 'true' })}`, headers: { cookie: 'test_session=status-test' } })
    assert.equal(selection.statusCode, 200, selection.body)
    assert.deepEqual(selection.json().ids, ['rec-status-1', 'rec-status-2'])
    roles = ['sales']
    try {
      const own = await list(params)
      assert.equal(own.total, 1)
      assert.deepEqual(own.quotes.map(row => row.localId), [id(1)])
    } finally { roles = ['super_admin'] }
    const outsideDates = JSON.parse(params.columnFilters)
    outsideDates[0].values = ['2026-11-11', '2026-11-11']
    assert.equal((await list({ ...params, columnFilters: JSON.stringify(outsideDates) })).total, 0)
  })

  await t.test('contract changes, withdrawal, review and reissue stay aligned across list, filters and live rows', async () => {
    for (const [contract, labor, label, sent] of [
      ['已变更', '审核通过', '合同已变更', 1],
      ['已撤回', '老板审核', '撤回工费审核', 1],
      ['未下发', '老板审核', '已下生产单', 1],
      ['已下发', '审核通过', '已下发供应商', 2],
    ] as const) {
      await client.query('UPDATE production_quotes SET contract_status = $1, labor_status = $2 WHERE id = $3', [contract, labor, id(21)])
      const body = await list()
      assert.equal(body.quotes.find(row => row.localId === id(1))?.orderStatus, label)
      assert.equal(body.summary.sent, sent)
      assert.equal(body.summary.productionOrdered, 2)
      assert.ok((await list(filter(label))).quotes.some(row => row.localId === id(1)))
      const live = await event()
      assert.equal(live?.quote?.orderStatus, label)
      assert.equal(live?.quote?.hasProductionOrder, true)
    }
  })

  await t.test('visibility still restricts lists, filter export selection and live rows', async () => {
    roles = ['sales']
    assert.deepEqual((await list(filter('已下发供应商'))).quotes.map(row => row.localId), [id(1)])
    const selection = await app.inject({ method: 'GET', url: `/api/quotes?${new URLSearchParams({ ...filter('已下发供应商'), idsOnly: 'true' })}`, headers: { cookie: 'test_session=status-test' } })
    assert.equal(selection.statusCode, 200, selection.body)
    assert.deepEqual(selection.json().ids, ['rec-status-1'])
    const hidden = await loadQuoteSsePayload(pool, { ...adminScope, isSuperAdmin: false, hasSalesRole: true }, { localId: id(2), action: 'updated' })
    assert.equal(hidden, null)
    roles = ['super_admin']
  })

  await t.test('failed live extras remain unknown and do not report a false production membership', async () => {
    failExtras = true
    const live = await event()
    assert.equal(live?.quote?.orderStatus, null)
    assert.equal(live?.quote?.hasProductionOrder, undefined)
    failExtras = false
    assert.equal((await event())?.quote?.hasProductionOrder, true)
  })
  assert.deepEqual((await client.query('SELECT * FROM quotes ORDER BY id')).rows, beforeQuotes)
})
