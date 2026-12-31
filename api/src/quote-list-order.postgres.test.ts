import assert from 'node:assert/strict'
import test from 'node:test'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

const connectionString = process.env.TEST_DATABASE_URL
const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const businessId = (number: number) => `BJ20261110${String(number).padStart(4, '0')}`
const headers = { cookie: 'test_session=isolated-test' }
const urgentEarly = '2026-10-01T08:00:00Z'
const urgentLate = '2026-10-02T08:00:00Z'

type ExplainNode = { 'Relation Name'?: string; 'Actual Loops': number; Plans?: ExplainNode[] }

function planNodes(node: ExplainNode): ExplainNode[] {
  return [node, ...(node.Plans ?? []).flatMap(planNodes)]
}

test('quote list and previous pending order execute on isolated PostgreSQL', { skip: !connectionString }, async (t) => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && /test/i.test(decodeURIComponent(target.pathname)))
  const client = new Client({ connectionString, statement_timeout: 10_000 })
  await client.connect()
  t.after(() => client.end())
  await client.query(`
    SET search_path TO pg_temp;
    CREATE TEMP TABLE quotes (
      id uuid PRIMARY KEY, owner_id uuid, feishu_record_id text, status text NOT NULL,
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
    CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id, created_at DESC);
    CREATE TEMP TABLE quote_calculations (id uuid, quote_id uuid, version integer, created_at timestamptz, inputs jsonb, result_amount numeric);
    CREATE TEMP TABLE quote_recognition_views (quote_id uuid, viewer_union_id text, viewed_at timestamptz);
    CREATE TEMP TABLE production_orders (id uuid, quote_id uuid, feishu_record_id text, deleted_at timestamptz);
    CREATE TEMP TABLE production_quotes (id uuid, production_record_id text, production_order_id uuid,
      contract_status text, labor_status text, deleted_at timestamptz, updated_at timestamptz, payload jsonb)
  `)
  await client.query(`INSERT INTO users VALUES ($1, 'on_designer', '设计开发验收', NULL, true);
  `, [id(900)])
  await client.query("INSERT INTO roles VALUES ($1, 'design_dev')", [id(901)])
  await client.query('INSERT INTO role_assignments VALUES ($1, $2, true)', [id(900), id(901)])
  let roles = ['sales']
  let workflowLookup: { sql: string; values?: unknown[] } | undefined
  let queryTail = Promise.resolve()
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', user_id: id(100), name: '测试用户', avatar_url: null, acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: roles.map(code => ({ code })) }
      if (sql.includes('AS record_id') && sql.includes('FROM quotes q')) workflowLookup = { sql, values }
      // Requests issue parallel reads, but all must share the one connection's temporary tables.
      const result = queryTail.then(() => client.query(sql, values))
      queryTail = result.then(() => undefined, () => undefined)
      return result
    },
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  t.after(() => app.close())

  async function quote(number: number, position: number, input: {
    status?: string
    urgentAt?: string
    hiddenOwner?: boolean
    otherQuoter?: boolean
    customer?: string
    description?: string
    deleted?: boolean
    recognizing?: boolean
  } = {}) {
    const payload = { fields: {
      业务员: [{ id: 'on_designer', id_type: 'union_id' }],
      客户名称: input.customer ?? 'A',
      产品描述: input.description,
      报价员: [{ id: input.otherQuoter ? 'on_other' : 'on_test', id_type: 'union_id' }],
      ...(input.recognizing ? { 识别状态: '识别中' } : {}),
    } }
    await client.query(`INSERT INTO quotes
      (id, owner_id, feishu_record_id, status, payload, deleted_at, created_at, updated_at, review_submitted_at, urgent_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $7, $8)`,
    [id(number), id(input.hiddenOwner ? 101 : 100), `rec-${number}`, input.status ?? 'quote_review', payload,
      input.deleted ? urgentEarly : null, new Date(Date.UTC(2026, 8, 1 + number)), input.urgentAt ?? null])
    await client.query('INSERT INTO quote_list_positions VALUES ($1, $2)', [id(number), position])
    await client.query("INSERT INTO business_record_ids VALUES ('quotation', $1, $2)", [id(number), businessId(number)])
  }

  async function list(query: Record<string, string>, expected: number[], total: number) {
    const response = await app.inject({ method: 'GET', url: `/api/quotes?${new URLSearchParams({ status: 'design', ...query })}`, headers })
    assert.equal(response.statusCode, 200, response.body)
    const body = response.json<{ quotes: Array<{ businessId: string; position?: unknown; canEditForWorkflow: boolean }>; total: number; nextCursor: unknown }>()
    assert.deepEqual(body.quotes.map(row => row.businessId), expected.map(businessId))
    assert.equal(body.total, total)
    assert.equal(body.nextCursor, null)
    assert.ok(body.quotes.every(row => row.position === undefined))
    return body.quotes
  }

  async function previous(afterAction: 'submit_review' | 'approve', currentRecordId: string, expected: number | null) {
    const response = await app.inject({ method: 'GET', url: `/api/workflow/next?${new URLSearchParams({ recordType: 'quote', afterAction, currentRecordId })}`, headers })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json(), { recordId: expected === null ? null : businessId(expected) })
  }

  await t.test('design salesperson quotes retain visibility restrictions and shared ordering across roles', async () => {
    await quote(1, 10, { status: 'business_confirmation' })
    await quote(9, 5, { status: 'business_confirmation' }) // copy below its source in descending order
    await quote(2, 30)
    await quote(3, 40, { urgentAt: urgentEarly, customer: 'B' })
    await quote(4, 50, { urgentAt: urgentLate })
    await quote(5, 60, { hiddenOwner: true, otherQuoter: true, urgentAt: urgentLate })
    await quote(6, 70, { otherQuoter: true })
    await quote(7, 80, { deleted: true, urgentAt: urgentLate })
    await quote(8, 90, { status: 'business_confirmation', urgentAt: urgentLate })
    roles = ['sales']
    await list({ pageSize: '3' }, [4, 3, 8], 7)
    await list({ page: '2', pageSize: '3' }, [6, 2, 1], 7)
    await list({ page: '3', pageSize: '3' }, [9], 7)
    await list({ status: '报价审核' }, [4, 3, 6, 2], 4)
    roles = ['quoter']
    await list({}, [4, 3, 2], 3)
    roles = ['super_admin']
    await list({}, [5, 4, 3, 8, 6, 2, 1, 9], 8)
  })

  await t.test('old cursor coordinates do not change page results or totals', async () => {
    roles = ['sales']
    const oldCursor = { afterCreatedAt: '2020-01-01T00:00:00Z', afterId: id(9), afterBatchId: id(99), afterSeq: '1' }
    await list({ status: '业务确认', page: '2', pageSize: '1', ...oldCursor }, [1], 3)
    await list({ status: '业务确认', pageSize: '1' }, [8], 3)
  })

  await t.test('explicit and view sorts preserve their order, with shared positions for ties and default restored on clear', async () => {
    roles = ['sales']
    await list({ sortField: 'customer', sortDirection: 'asc' }, [8, 6, 4, 2, 1, 9, 3], 7)
    await list({ sortRules: JSON.stringify([{ field: 'customer', direction: 'desc' }]) }, [3, 8, 6, 4, 2, 1, 9], 7)
    await list({}, [4, 3, 8, 6, 2, 1, 9], 7)
  })

  await t.test('description and customer searches filter independently and preserve their default order', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids')
    roles = ['sales']
    await quote(1, 10, { description: 'MOC-银戒' })
    await quote(2, 20, { description: '戒指 moc-02' })
    await quote(3, 30, { customer: 'MOC-' })
    await quote(4, 40, { customer: 'moc-客户' })
    await quote(5, 50, { customer: '客户 MOC-' })
    const search = { page: '1', pageSize: '10', query: 'MOC-', status: 'all' }
    await list({ ...search, searchScope: 'description' }, [2, 1], 2)
    await list({ ...search, searchScope: 'customer' }, [3, 4, 5], 3)
    await list({ ...search, searchScope: 'description', query: 'MOC- 戒指' }, [2], 1)
    await list({ ...search, searchScope: 'description', query: 'MOC-99' }, [], 0)
  })

  await t.test('submit uses the source position after the status changes, skips hidden and recognizing quotes, and rejects hidden anchors', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids')
    await quote(10, 10, { status: 'business_confirmation' })
    await quote(12, 20, { status: 'returned' })
    await quote(13, 30, { status: 'business_confirmation', recognizing: true })
    await quote(14, 40, { status: 'business_confirmation', hiddenOwner: true })
    await quote(15, 50, { urgentAt: urgentEarly }) // now in review
    await quote(16, 60, { status: 'business_confirmation' })
    await quote(17, 70, { hiddenOwner: true })
    roles = ['sales']
    for (const current of [businessId(15), 'rec-15', id(15)]) await previous('submit_review', current, 16)
    await previous('submit_review', businessId(17), null)
    await previous('submit_review', businessId(10), 12)
    await previous('submit_review', businessId(16), null)
    await previous('submit_review', businessId(99), null)
  })

  await t.test('review and approved views page by their displayed times, retaining urgency, visibility, ties and manual sorting', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids, audit_logs')
    await quote(30, 90)
    await quote(31, 80)
    await quote(32, 70, { urgentAt: urgentEarly })
    await quote(33, 60, { urgentAt: urgentLate })
    await quote(34, 50)
    await quote(35, 40)
    await quote(36, 30)
    await quote(37, 20, { hiddenOwner: true, otherQuoter: true })
    await quote(38, 10)
    await client.query('UPDATE quotes SET review_submitted_at = NULL')
    await client.query("UPDATE quotes SET review_submitted_at = '2026-11-11T01:00:00Z' WHERE id = ANY($1::uuid[])", [[id(30), id(32)]])
    await client.query("UPDATE quotes SET review_submitted_at = '2026-11-11T03:00:00Z' WHERE id = ANY($1::uuid[])", [[id(31), id(33), id(38)]])
    await client.query("UPDATE quotes SET payload = jsonb_set(payload, '{fields,业务提交时间}', $2::jsonb) WHERE id = $1", [id(35), JSON.stringify('2026-11-11T02:00:00Z')])
    await client.query("UPDATE quotes SET payload = jsonb_set(payload, '{fields,业务提交时间}', $2::jsonb) WHERE id = $1", [id(36), JSON.stringify('无效时间')])
    await client.query("INSERT INTO audit_logs VALUES ($1, $2, 'quote', $3, 'quote.submit_review', '2026-11-11T02:30:00Z', NULL)", [id(300), id(100), id(34)])
    // The stored submission time takes priority over later audit history / imported text.
    await client.query("INSERT INTO audit_logs VALUES ($1, $2, 'quote', $3, 'quote.submit_review', '2026-11-11T04:00:00Z', NULL)", [id(301), id(100), id(30)])
    roles = ['sales']
    await list({ status: '报价审核', pageSize: '3' }, [33, 32, 31], 8)
    await list({ status: '报价审核', pageSize: '3', page: '2' }, [38, 34, 35], 8)
    await list({ status: '报价审核', pageSize: '3', page: '3' }, [30, 36], 8)
    roles = ['quoter']
    await list({ status: '报价审核' }, [33, 32, 31, 38, 34, 35, 30, 36], 8)
    roles = ['super_admin']
    await list({ status: '报价审核' }, [33, 32, 31, 38, 34, 35, 30, 36, 37], 9)
    roles = ['sales']
    await list({ status: '报价审核', sortField: 'submittedAt', sortDirection: 'asc' }, [30, 31, 32, 33, 34, 35, 36, 38], 8)
    await list({ status: '报价审核', sortRules: JSON.stringify([{ field: 'submittedAt', direction: 'asc' }]) }, [30, 31, 32, 33, 34, 35, 36, 38], 8)
    await list({ status: '报价审核', sortRules: '[]' }, [33, 32, 31, 38, 34, 35, 30, 36], 8)
    await client.query("UPDATE quotes SET status = 'approved'")
    await client.query(`INSERT INTO audit_logs (id, actor_id, entity_type, entity_id, action, created_at)
      VALUES ($1, $2, 'quote', $3, 'quote.approve', '2026-11-11T01:00:00Z'),
             ($4, $2, 'quote', $5, 'quote.approve', '2026-11-11T02:00:00Z'),
             ($6, $2, 'quote', $3, 'quote.approve', '2026-11-11T03:00:00Z'),
             ($7, $2, 'quote', $8, 'quote.approve', '2026-11-11T03:00:00Z')`,
    [id(310), id(100), id(31), id(311), id(30), id(312), id(313), id(38)])
    await list({ status: '审核通过', pageSize: '2' }, [31, 38], 8)
    await list({ status: '审核通过', pageSize: '2', page: '2' }, [30, 32], 8)
    await list({ status: '审核通过', pageSize: '2', page: '4' }, [35, 36], 8)
    await list({ status: '审核通过', sortField: 'submittedAt', sortDirection: 'asc' }, [30, 31, 32, 33, 34, 35, 36, 38], 8)
    await list({ status: '审核通过' }, [31, 38, 30, 32, 33, 34, 35, 36], 8)
    await list({}, [30, 31, 32, 33, 34, 35, 36, 38], 8)
  })

  await t.test('approval anchors on pre-action urgency, honors assignments, and reads one approval history', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids')
    await quote(20, 4)
    await quote(21, 10, { urgentAt: urgentEarly })
    await quote(22, 40, { urgentAt: urgentLate, otherQuoter: true })
    await quote(23, 45, { urgentAt: urgentLate, recognizing: true })
    await quote(24, 46, { urgentAt: urgentLate, deleted: true })
    await quote(25, 49)
    await quote(26, 50, { status: 'approved' })
    await quote(27, 60, { urgentAt: urgentEarly })
    await client.query('INSERT INTO quote_quoter_access VALUES ($1, $3, true), ($2, $3, true)', [id(26), id(22), 'on_test'])
    await client.query("INSERT INTO audit_logs VALUES ($1, $2, 'quote', $3, 'quote.approve', $4, $5)",
      [id(201), id(100), id(26), urgentLate, { status: 'quote_review', urgentAt: urgentEarly }])
    roles = ['quoter']
    await previous('approve', businessId(26), 27)
    assert.ok(workflowLookup)
    const { rows } = await client.query<{ 'QUERY PLAN': Array<{ Plan: ExplainNode }> }>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${workflowLookup.sql}`, workflowLookup.values,
    )
    const auditLoops = planNodes(rows[0]!['QUERY PLAN'][0]!.Plan)
      .filter(node => node['Relation Name'] === 'audit_logs' && node['Actual Loops'] > 0)
      .map(node => node['Actual Loops'])
    assert.deepEqual(auditLoops, [1])
    await previous('approve', businessId(21), 27)
    await previous('approve', businessId(27), null)
    await previous('approve', businessId(20), 25)
    await client.query("INSERT INTO audit_logs VALUES ($1, $2, 'quote', $3, 'quote.approve', $4, $5)",
      [id(202), id(100), id(26), '2026-10-03T08:00:00Z', { status: 'quote_review' }])
    await previous('approve', businessId(26), 21) // ordinary anchor follows the last urgent row
    await client.query('DELETE FROM quote_quoter_access WHERE quote_id = $1', [id(26)])
    await client.query(`UPDATE quotes SET payload = jsonb_set(payload, '{fields,报价员}', $2) WHERE id = $1`,
      [id(26), JSON.stringify([{ id: 'on_other', id_type: 'union_id' }])])
    await previous('approve', businessId(26), null)
  })

  await t.test('approval advances to the nearest newer submission, including equal and missing times', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids, audit_logs, quote_quoter_access')
    for (const [number, position] of [[40, 90], [41, 80], [42, 70], [43, 60], [44, 50]]) await quote(number!, position!)
    await client.query('UPDATE quotes SET review_submitted_at = NULL')
    await client.query("UPDATE quotes SET review_submitted_at = '2026-11-11T01:00:00Z' WHERE id = $1", [id(41)])
    await client.query("UPDATE quotes SET review_submitted_at = '2026-11-11T02:00:00Z' WHERE id = ANY($1::uuid[])", [[id(42), id(43)]])
    roles = ['quoter']
    await previous('approve', businessId(41), 43)
    await previous('approve', businessId(43), 42)
    await previous('approve', businessId(42), null)
    await previous('approve', businessId(44), 40)
    await previous('approve', businessId(40), 41)
  })

  await t.test('imported numeric submission times preserve zero and milliseconds without accepting invalid text', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids, audit_logs, quote_quoter_access')
    for (const [number, time] of [[50, null], [51, 0], [52, 1794358800000], [53, 'infinity']] as const) {
      await quote(number, number)
      await client.query("UPDATE quotes SET review_submitted_at = NULL, payload = jsonb_set(payload, '{fields,业务提交时间}', $2::jsonb) WHERE id = $1", [id(number), JSON.stringify(time)])
    }
    roles = ['sales']
    await list({ status: '报价审核' }, [52, 51, 53, 50], 4)
  })

  await t.test('all restores role-specific time order while design retains copy positions across pages', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids, audit_logs, quote_quoter_access')
    for (const [number, position] of [[60, 100], [61, 90], [62, 200], [63, 300], [64, 400], [65, 500], [66, 600], [67, 700]]) {
      await quote(number!, position!, {
        ...(number! >= 65 ? { urgentAt: number === 65 ? urgentEarly : urgentLate } : {}),
        ...(number === 67 ? { hiddenOwner: true, otherQuoter: true } : {}),
      })
    }
    const fixtures = [
      [60, '2026-11-01', '2026-11-08', null, null],
      [61, '2026-11-05', null, null, null], // a recent copy stays below its source only in design
      [62, '2026-11-04', '2026-11-10', null, null],
      [63, '2026-11-06', '2026-11-10', id(999), 1],
      [64, '2026-11-06', '2026-11-09', id(999), 2],
      [65, '2026-11-02', '2026-11-12', null, null],
      [66, '2026-11-03', '2026-11-07', null, null],
    ] as const
    for (const [number, created, submitted, batch, sequence] of fixtures) {
      await client.query('UPDATE quotes SET created_at = $2, review_submitted_at = $3, upload_batch_id = $4, upload_seq = $5 WHERE id = $1',
        [id(number), created, submitted, batch, sequence])
    }
    // A newer urgent quote with an older shared position distinguishes urgency order from shared order.
    await client.query('UPDATE quotes SET urgent_at = $2 WHERE id = $1', [id(65), '2026-11-13'])
    roles = ['sales']
    await list({ status: 'all', pageSize: '3' }, [65, 66, 63], 7)
    await list({ status: 'all', pageSize: '3', page: '2' }, [64, 61, 62], 7)
    await list({ status: 'all', pageSize: '3', page: '3' }, [60], 7)
    await list({ status: 'design', pageSize: '3' }, [66, 65, 64], 7)
    await list({ status: 'design', pageSize: '3', page: '2' }, [63, 62, 60], 7)
    await list({ status: 'design', pageSize: '3', page: '3' }, [61], 7)
    for (const selectedRoles of [['quoter'], ['sales', 'quoter']]) {
      roles = selectedRoles
      await list({ status: 'all' }, [65, 66, 63, 62, 64, 60, 61], 7)
      await list({ status: 'design' }, [66, 65, 64, 63, 62, 60, 61], 7)
    }
    roles = ['super_admin']
    await list({ status: 'all' }, [65, 67, 66, 63, 64, 61, 62, 60], 8)
    await list({ status: 'design' }, [67, 66, 65, 64, 63, 62, 60, 61], 8)
    roles = ['sales']
    for (const status of ['all', 'design']) {
      await list({ status, sortField: 'submittedAt', sortDirection: 'asc' }, [60, 65, 66, 62, 61, 64, 63], 7)
      const response = await app.inject({ method: 'GET', url: `/api/quotes?status=${status}&idsOnly=1`, headers })
      assert.equal(response.statusCode, 200)
      assert.equal(response.json().total, 7)
      assert.deepEqual(response.json().ids, ['rec-60', 'rec-61', 'rec-62', 'rec-63', 'rec-64', 'rec-65', 'rec-66'])
    }
    await list({ status: 'all' }, [65, 66, 63, 64, 61, 62, 60], 7)
    await list({ status: 'design' }, [66, 65, 64, 63, 62, 60, 61], 7)
  })

  await t.test('design membership uses active assigned identities for counts, pages, filters and all-selection', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids, audit_logs, quote_quoter_access')
    for (const number of [80, 81, 82, 83, 84, 85, 86]) await quote(number, number, { hiddenOwner: number === 86 })
    await client.query("INSERT INTO users VALUES ($1, 'on_normal', '设计开发验收', NULL, true), ($2, 'on_disabled', '停用设计', NULL, false)", [id(902), id(903)])
    await client.query('INSERT INTO role_assignments VALUES ($1, $3, true), ($2, $3, false)', [id(903), id(902), id(901)])
    for (const [number, person] of [
      [82, [{ id: 'on_normal', id_type: 'union_id' }]],
      [83, []], [84, [{ id: 'on_disabled', id_type: 'union_id' }]],
      [85, [{ id: 'ou_invalid', id_type: 'open_id', name: '设计开发验收' }]],
    ] as const) await client.query("UPDATE quotes SET payload = jsonb_set(payload, '{fields,业务员}', $2::jsonb) WHERE id = $1", [id(number), JSON.stringify(person)])
    roles = ['super_admin']
    await list({ pageSize: '2' }, [86, 81], 3)
    await list({ page: '2', pageSize: '2' }, [80], 3)
    const response = await app.inject({ method: 'GET', url: '/api/quotes?status=design', headers })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().summary.all, 7)
    assert.equal(response.json().summary.design, 3)
    await list({ query: 'A', sortField: 'submittedAt', sortDirection: 'asc' }, [80, 81, 86], 3)
    for (const columnFilters of ['', JSON.stringify([{ field: 'customer', values: ['A'] }])]) {
      roles = ['sales']
      const selection = await app.inject({ method: 'GET', url: `/api/quotes?${new URLSearchParams({ status: 'design', idsOnly: '1', columnFilters })}`, headers })
      assert.equal(selection.statusCode, 200, selection.body)
      assert.equal(selection.json().total, 2)
      assert.deepEqual(selection.json().ids, ['rec-80', 'rec-81'])
    }
    await list({}, [81, 80], 2)
    await client.query('UPDATE role_assignments SET is_active = false WHERE user_id = $1', [id(900)])
    await list({}, [], 0)
    await client.query('UPDATE role_assignments SET is_active = true WHERE user_id = $1', [id(900)])
    await client.query("UPDATE quotes SET payload = jsonb_set(payload, '{fields,业务员}', $2::jsonb) WHERE id = $1", [id(81), JSON.stringify([{ union_id: 'on_normal' }])])
    await list({}, [80], 1)
    await client.query('UPDATE role_assignments SET is_active = true WHERE user_id = $1', [id(902)])
    await list({}, [82, 81, 80], 3)
    await client.query('UPDATE quotes SET deleted_at = now() WHERE id = $1', [id(80)])
    await list({}, [82, 81], 2)
    await client.query('UPDATE users SET is_active = false WHERE id = $1', [id(902)])
    await list({}, [], 0)
  })

  await t.test('quoter list marks workflow edit only on assigned or write-granted eligible quotes', async () => {
    await client.query('TRUNCATE quotes, quote_list_positions, business_record_ids, audit_logs, quote_quoter_access')
    const customer = '报价办理资格验收'
    await quote(91, 91, { customer, hiddenOwner: true })
    await quote(92, 92, { customer, hiddenOwner: true, otherQuoter: true })
    await quote(93, 93, { customer, hiddenOwner: true, otherQuoter: true, status: 'returned' })
    await quote(94, 94, { customer, hiddenOwner: true, status: 'returned' })
    await quote(95, 95, { customer, hiddenOwner: true, status: 'approved' })
    await quote(96, 96, { customer, otherQuoter: true })
    await quote(97, 97, { customer, hiddenOwner: true, status: 'business_confirmation' })
    await client.query(`INSERT INTO quote_quoter_access (quote_id, quoter_union_id, can_write)
      VALUES ($1, 'on_test', true), ($2, 'on_test', true), ($3, 'on_test', true), ($4, 'on_test', true),
             ($5, 'on_test', false), ($5, 'on_other', true)`,
    [id(92), id(93), id(95), id(97), id(96)])

    roles = ['quoter']
    const rows = await list({ status: 'all' }, [95, 94, 93, 92, 91], 5)
    assert.deepEqual(rows.map(row => row.canEditForWorkflow), [false, false, true, true, true])
    const search = { query: customer, searchScope: 'customer' }
    const reviewRows = await list({ ...search, status: '报价审核' }, [92, 91], 2)
    assert.deepEqual(reviewRows.map(row => row.canEditForWorkflow), [true, true])

    roles = ['quoter', 'sales']
    const visibleThroughSales = await list({ ...search, status: 'all' }, [96, 95, 94, 93, 92, 91], 6)
    assert.deepEqual(visibleThroughSales.map(row => row.canEditForWorkflow), [false, false, false, true, true, true])
  })
})
