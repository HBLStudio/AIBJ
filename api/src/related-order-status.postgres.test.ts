import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { quoteCategorySummarySql, quoteHasProductionOrderSql, quoteOrderStatusFilterSql, quoteOrderStatusSql, quoteSentFilterSql, relatedOrderStatusOptions } from './related-order-status.js'

const connectionString = process.env.TEST_DATABASE_URL
const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const earlier = '2026-11-01T00:00:00Z'
const later = '2026-11-02T00:00:00Z'
type Fixture = { number: number; expected: string; production: boolean; sent: boolean }

test('quote order statuses execute consistently on isolated PostgreSQL', { skip: !connectionString }, async (t) => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && /test/i.test(decodeURIComponent(target.pathname)))
  const client = new Client({ connectionString, statement_timeout: 10_000 })
  await client.connect()
  t.after(async () => { try { await client.query('ROLLBACK') } finally { await client.end() } })
  await client.query(`BEGIN; SET LOCAL search_path TO pg_temp;
    CREATE TEMP TABLE quotes (id uuid PRIMARY KEY, feishu_record_id text, payload jsonb, deleted_at timestamptz);
    CREATE TEMP TABLE users (id uuid PRIMARY KEY, feishu_union_id text, is_active boolean);
    CREATE TEMP TABLE roles (id uuid PRIMARY KEY, code text);
    CREATE TEMP TABLE role_assignments (user_id uuid, role_id uuid, is_active boolean);
    CREATE TEMP TABLE production_orders (id uuid PRIMARY KEY, quote_id uuid, feishu_record_id text, deleted_at timestamptz);
    CREATE TEMP TABLE production_quotes (id uuid PRIMARY KEY, production_order_id uuid, production_record_id text,
      contract_status text, labor_status text, updated_at timestamptz, payload jsonb, deleted_at timestamptz)`)

  const fixtures: Fixture[] = []
  async function quote(number: number, expected: string, production: boolean, sent: boolean, options: { deleted?: boolean; noExternalId?: boolean } = {}) {
    fixtures.push({ number, expected, production, sent })
    await client.query('INSERT INTO quotes VALUES ($1, $2, $3, $4)',
      [id(number), options.noExternalId ? null : `quote-${number}`, { fields: {} }, options.deleted ? later : null])
    if (production) await order(number)
  }
  async function order(number: number, deleted = false) {
    await client.query('INSERT INTO production_orders VALUES ($1, $2, $3, $4)', [id(100 + number), id(number), `production-${number}`, deleted ? later : null])
  }
  async function labor(number: number, contractStatus: string | null, laborStatus: string | null, link: 'direct' | 'local' | 'external', options: { sequence?: number; updatedAt?: string; deleted?: boolean } = {}) {
    await client.query('INSERT INTO production_quotes VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [
      id(1000 + number * 10 + (options.sequence ?? 0)), link === 'local' ? id(100 + number) : null,
      link === 'external' ? `production-${number}` : null, contractStatus, laborStatus, options.updatedAt ?? earlier,
      { fields: link === 'direct' ? { 关联报价ID: `quote-${number}` } : {} }, options.deleted ? later : null,
    ])
  }

  await quote(1, '已下发供应商', true, true)
  await labor(1, '已下发', '审核通过', 'local')
  await quote(2, '合同已变更', true, false)
  await labor(2, '已变更', '审核通过', 'local')
  await quote(3, '撤回工费审核', true, false)
  await labor(3, '已撤回', '老板审核', 'external')
  await quote(4, '已下生产单', true, false)
  await labor(4, '未下发', '老板审核', 'local')
  await quote(5, '已下生产单', true, false)
  await quote(6, '未下生产单', false, false)
  await quote(7, '已下发供应商', false, true)
  await labor(7, '已下发', '审核通过', 'direct')
  for (const [offset, laborStatus, expected] of [
    [0, '报价处理', '工费报价处理中'], [1, '老板审核', '工费待审核'], [2, '审核通过', '工费审核通过'],
    [3, '退回报价', '工费退回报价'], [4, '退回跟单', '工费退回跟单'],
  ] as const) {
    await quote(8 + offset, expected, false, false)
    await labor(8 + offset, null, laborStatus, 'direct')
  }
  await quote(13, '已下生产单', true, false)
  await labor(13, '已下发', '审核通过', 'local')
  await labor(13, '未下发', '报价处理', 'local', { sequence: 1, updatedAt: later })
  await quote(14, '合同已变更', true, false)
  await labor(14, '已下发', '审核通过', 'local')
  await labor(14, '已变更', '审核通过', 'local', { sequence: 1 })
  await quote(15, '已下发供应商', true, true)
  await labor(15, '已下发', '审核通过', 'local')
  await labor(15, '已撤回', '老板审核', 'local', { sequence: 1, updatedAt: later, deleted: true })
  await quote(16, '未下生产单', false, false)
  await order(16, true)
  await labor(16, '已下发', '审核通过', 'local')
  await quote(17, '已下发供应商', false, true)
  await order(17, true)
  await labor(17, '已下发', '审核通过', 'direct')
  await quote(18, '已下发供应商', true, true, { noExternalId: true })
  await labor(18, '已下发', '审核通过', 'local')
  await quote(19, '已下发供应商', true, true)
  await labor(19, ' 已下发 ', '审核通过', 'external')
  await quote(20, '已下生产单', true, false)
  await labor(20, '', '审核通过', 'local')
  await quote(21, '未下生产单', false, false, { noExternalId: true })
  await quote(22, '未下发供应商', false, false)
  await labor(22, '', null, 'direct')
  await quote(23, '未下生产单', false, false)
  await labor(23, '已下发', '审核通过', 'direct', { deleted: true })

  for (const fixture of fixtures) {
    await t.test(`row ${fixture.number} displays ${fixture.expected}`, async () => {
      const result = await client.query(`SELECT ${quoteOrderStatusSql()} AS status,
        ${quoteHasProductionOrderSql()} AS has_production, ${quoteSentFilterSql()} AS is_sent
        FROM quotes q WHERE q.id = $1`, [id(fixture.number)])
      assert.equal(result.rows[0].status, fixture.expected)
      assert.equal(result.rows[0].has_production, fixture.production)
      assert.equal(result.rows[0].is_sent, fixture.sent)
    })
  }
  for (const status of relatedOrderStatusOptions) {
    await t.test(`column selection ${status} agrees with displayed progress`, async () => {
      const result = await client.query(`SELECT q.id FROM quotes q WHERE q.deleted_at IS NULL AND ${quoteOrderStatusFilterSql('$1')} ORDER BY q.id`, [[status]])
      assert.deepEqual(result.rows.map(row => row.id), fixtures.filter(fixture => fixture.expected === status).map(fixture => id(fixture.number)))
    })
  }
  await t.test('sent and production categories overlap and ignore deleted links', async () => {
    const sent = await client.query(`SELECT q.id FROM quotes q WHERE q.deleted_at IS NULL AND ${quoteSentFilterSql()} ORDER BY q.id`)
    assert.deepEqual(sent.rows.map(row => row.id), [1, 7, 15, 17, 18, 19].map(id))
    const summary = await client.query(quoteCategorySummarySql('q.deleted_at IS NULL'))
    assert.equal(summary.rows[0].all, '23')
    assert.equal(summary.rows[0].sent, '6')
    assert.equal(summary.rows[0].production_ordered, '11')
    const overlap = await client.query(quoteCategorySummarySql('q.deleted_at IS NULL AND q.id = $1'), [id(1)])
    assert.equal(overlap.rows[0].sent, '1')
    assert.equal(overlap.rows[0].production_ordered, '1')
  })
  await t.test('contract change, withdrawal, reapproval and redispatch update progress without losing production membership', async () => {
    for (const [contractStatus, laborStatus, expected, sent] of [
      ['已变更', '审核通过', '合同已变更', '0'], ['已撤回', '老板审核', '撤回工费审核', '0'],
      ['未下发', '审核通过', '已下生产单', '0'], ['已下发', '审核通过', '已下发供应商', '1'],
    ]) {
      await client.query('UPDATE production_quotes SET contract_status = $1, labor_status = $2 WHERE id = $3', [contractStatus, laborStatus, id(1010)])
      const row = await client.query(`SELECT ${quoteOrderStatusSql()} AS status FROM quotes q WHERE q.id = $1`, [id(1)])
      assert.equal(row.rows[0].status, expected)
      const selected = await client.query(`SELECT q.id FROM quotes q WHERE q.id = $1 AND ${quoteOrderStatusFilterSql('$2')}`, [id(1), [expected]])
      assert.deepEqual(selected.rows.map(item => item.id), [id(1)])
      const summary = await client.query(quoteCategorySummarySql('q.deleted_at IS NULL AND q.id = $1'), [id(1)])
      assert.equal(summary.rows[0].sent, sent)
      assert.equal(summary.rows[0].production_ordered, '1')
    }
  })
  await t.test('multiple production orders use the latest valid contract and duplicated paths do not double count', async () => {
    await client.query('UPDATE production_quotes SET payload = $1 WHERE id = $2', [{ fields: { 关联报价ID: 'quote-1' } }, id(1010)])
    await client.query('INSERT INTO production_orders VALUES ($1, $2, $3, NULL)', [id(301), id(1), 'second-production'])
    await client.query('INSERT INTO production_quotes VALUES ($1, $2, NULL, $3, $4, $5, $6, NULL)',
      [id(3010), id(301), '已变更', '审核通过', later, { fields: {} }])
    const row = await client.query(`SELECT ${quoteOrderStatusSql()} AS status FROM quotes q WHERE q.id = $1`, [id(1)])
    assert.equal(row.rows[0].status, '合同已变更')
    const summary = await client.query(quoteCategorySummarySql('q.deleted_at IS NULL AND q.id = $1'), [id(1)])
    assert.equal(summary.rows[0].all, '1')
    assert.equal(summary.rows[0].sent, '0')
    assert.equal(summary.rows[0].production_ordered, '1')
    await client.query('UPDATE production_orders SET deleted_at = $1 WHERE id = $2', [later, id(301)])
    const afterDelete = await client.query(`SELECT ${quoteOrderStatusSql()} AS status FROM quotes q WHERE q.id = $1`, [id(1)])
    assert.equal(afterDelete.rows[0].status, '已下发供应商')
  })

  await t.test('selective multi-status filtering merges only related candidates despite thousands of unrelated records', async () => {
    await client.query(`
      INSERT INTO quotes
        SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
               'unrelated-quote-' || n, '{"fields":{}}'::jsonb, NULL
          FROM generate_series(10000, 17999) n;
      INSERT INTO production_orders
        SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
               ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
               'unrelated-production-' || n, NULL
          FROM generate_series(10000, 11999) n;
      INSERT INTO production_quotes
        SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
               ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
               'unrelated-production-' || n, '已下发', '审核通过', now(),
               jsonb_build_object('fields', jsonb_build_object('关联报价ID', 'unrelated-quote-' || n)), NULL
          FROM generate_series(10000, 11999) n;
      CREATE INDEX ON production_orders (quote_id) WHERE deleted_at IS NULL;
      CREATE INDEX ON production_quotes ((NULLIF(BTRIM(payload #>> '{fields,关联报价ID}'), '')), updated_at DESC, id DESC) WHERE deleted_at IS NULL;
      CREATE INDEX ON production_quotes (production_order_id, updated_at DESC, id DESC) WHERE deleted_at IS NULL AND production_order_id IS NOT NULL;
      CREATE INDEX ON production_quotes (production_record_id, updated_at DESC, id DESC) WHERE deleted_at IS NULL AND production_record_id IS NOT NULL;
      ANALYZE quotes; ANALYZE production_orders; ANALYZE production_quotes;
    `)
    const selectedStatuses = relatedOrderStatusOptions.filter(status => status !== '已下生产单')
    const sql = `SELECT q.id FROM quotes q WHERE q.deleted_at IS NULL
      AND q.id = ANY($1::uuid[]) AND ${quoteOrderStatusFilterSql('$2')} ORDER BY q.id`
    const params = [fixtures.map(fixture => id(fixture.number)), selectedStatuses]
    const selected = await client.query(sql, params)
    assert.deepEqual(selected.rows.map(row => row.id), fixtures.filter(fixture => fixture.expected !== '已下生产单').map(fixture => id(fixture.number)))
    const explain = await client.query('EXPLAIN (ANALYZE, FORMAT JSON) ' + sql, params)
    type Plan = { 'Relation Name'?: string; 'Node Type': string; 'Actual Loops': number; 'Actual Rows': number; Plans?: Plan[] }
    const nodes: Plan[] = []
    function walk(node: Plan) { nodes.push(node); for (const child of node.Plans ?? []) walk(child) }
    walk(explain.rows[0]['QUERY PLAN'][0].Plan)
    const laborLookups = nodes.filter(node => node['Relation Name'] === 'production_quotes')
    assert.ok(laborLookups.length > 0)
    // PostgreSQL may choose scans on the small temporary tables. Check the
    // amount merged per quote, rather than insisting on a particular index.
    const merges = nodes.filter(node => node['Node Type'] === 'Append')
    assert.ok(merges.length > 0)
    for (const node of merges) assert.ok(node['Actual Rows'] <= fixtures.length * 3,
      'each quote must not merge thousands of unrelated candidate records')
    for (const node of laborLookups) assert.ok(node['Actual Loops'] <= fixtures.length)
  })
})
