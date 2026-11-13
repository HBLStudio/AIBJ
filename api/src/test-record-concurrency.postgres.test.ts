import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { Client } from 'pg'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'

const isolated = { skip: !process.env.TEST_DATABASE_URL, timeout: 40_000 }
const tables = ['quotes', 'production_orders', 'production_quotes'] as const
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED'
// All connections and scenarios in one run must exercise the same revision,
// even when another agent is editing the migration concurrently.
let migrationSql: string | undefined
type Table = typeof tables[number]
type Pending = { done: boolean; result: Promise<void> }

async function fixture(t: test.TestContext) {
  const schema = `test_record_concurrency_${randomUUID().replaceAll('-', '')}`
  assert.match(schema, /^test_record_concurrency_[a-f0-9]{32}$/)
  const connections: Client[] = []
  let created = false
  const admin = new Client({
    connectionString: process.env.TEST_DATABASE_URL,
    connectionTimeoutMillis: 5000,
    options: '-c search_path=pg_catalog -c statement_timeout=12000 -c lock_timeout=10000',
  })
  await admin.connect()
  t.after(async () => {
    const cleanup = await Promise.allSettled(connections.map(async db => {
      try { await db.query('ROLLBACK') } finally { await db.end() }
    }))
    try {
      if (created) {
        await admin.query('SET search_path TO pg_catalog')
        await admin.query(`DROP SCHEMA "${schema}" CASCADE`)
        assert.equal((await admin.query('SELECT to_regnamespace($1) AS namespace', [schema])).rows[0].namespace, null)
      }
    } finally { await admin.end() }
    for (const result of cleanup) if (result.status === 'rejected') throw result.reason
  })
  await admin.query(`CREATE SCHEMA "${schema}"`)
  created = true
  await admin.query(`SET search_path TO "${schema}", pg_catalog`)
  await admin.query(`
    CREATE TABLE quotes(id uuid PRIMARY KEY, payload jsonb NOT NULL DEFAULT '{}',
      owner_id uuid, feishu_record_id text UNIQUE);
    CREATE TABLE production_orders(id uuid PRIMARY KEY, payload jsonb NOT NULL DEFAULT '{}',
      quote_id uuid REFERENCES quotes(id), source_production_order_id uuid REFERENCES production_orders(id),
      salesperson_union_id text, handler_union_id text, feishu_record_id text UNIQUE);
    CREATE TABLE production_quotes(id uuid PRIMARY KEY, payload jsonb NOT NULL DEFAULT '{}',
      production_order_id uuid REFERENCES production_orders(id), production_record_id text,
      source_production_quote_id uuid REFERENCES production_quotes(id), primary_quoter_union_id text,
      backup_quoter_union_id text, effective_quoter_union_id text, purchaser_union_id text, supplier_name text);
    CREATE TABLE supplier_contracts(id uuid PRIMARY KEY, production_quote_id uuid REFERENCES production_quotes(id),
      payload jsonb NOT NULL DEFAULT '{}', deleted_at timestamptz, supplier_name text, owner_id uuid);
    CREATE UNIQUE INDEX ON supplier_contracts(production_quote_id) WHERE deleted_at IS NULL;
    CREATE TABLE labor_fee_confirmations(id uuid PRIMARY KEY, production_quote_id uuid REFERENCES production_quotes(id),
      snapshot jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE reference_records(id uuid PRIMARY KEY, category text, payload jsonb, deleted_at timestamptz);
    CREATE TABLE users(id uuid PRIMARY KEY, feishu_union_id text, name text);
    CREATE TABLE attempt_receipts(label text PRIMARY KEY);
    CREATE TABLE jobs(id uuid PRIMARY KEY, payload jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE outbox_messages(id uuid PRIMARY KEY, payload jsonb NOT NULL DEFAULT '{}');
  `)
  const roster = await readFile(new URL('../../db/migrations/098_supplier_roster_purchasers.sql', import.meta.url), 'utf8')
  await admin.query(roster.slice(0, roster.indexOf('CREATE FUNCTION propagate_supplier_roster_purchaser')))
  migrationSql ??= await readFile(new URL('../../db/migrations/127_test_record_isolation.sql', import.meta.url), 'utf8')
  await admin.query(migrationSql)
  for (const name of [...tables, 'supplier_contracts', 'jobs', 'outbox_messages']) {
    const namespace = (await admin.query(`SELECT n.nspname FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.oid=to_regclass($1)`, [name])).rows[0]
    assert.equal(namespace?.nspname, schema)
  }
  async function connect() {
    const db = new Client({
      connectionString: process.env.TEST_DATABASE_URL,
      connectionTimeoutMillis: 5000,
      options: `-c search_path=${schema},pg_catalog -c statement_timeout=12000 -c lock_timeout=10000`,
    })
    await db.connect()
    connections.push(db)
    assert.deepEqual((await db.query('SELECT current_schemas(false)::text[] AS schemas')).rows[0].schemas, [schema, 'pg_catalog'])
    return db
  }
  const a = await connect(), b = await connect(), observer = await connect()
  const pid = async (db: Client) => Number((await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
  return { admin, a, b, observer, aPid: await pid(a), bPid: await pid(b) }
}

function pending(operation: Promise<unknown>): Pending {
  const state = { done: false, result: Promise.resolve() } as Pending
  state.result = operation.then(() => { state.done = true }, error => { state.done = true; throw error })
  // A blocked query may reject before the observing connection finishes polling.
  void state.result.catch(() => undefined)
  return state
}

async function blockedOrFinished(observer: Client, pid: number, blocker: number, operation: Pending) {
  const deadline = Date.now() + 7000
  while (Date.now() < deadline) {
    if (operation.done) { await operation.result; return 'finished' as const }
    const row = (await observer.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS blocked', [pid, blocker])).rows[0]
    if (row.blocked) return 'blocked' as const
    await delay(10)
  }
  assert.fail('Neither a real database lock wait nor a completed operation was observed')
}

async function noOutbound(db: Client) {
  for (const table of ['jobs', 'outbox_messages']) {
    assert.equal((await db.query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count, 0)
  }
}

async function marked(db: Client, table: Table, id: string) {
  const row = (await db.query(`SELECT payload FROM ${table} WHERE id=$1`, [id])).rows[0]
  assert.equal(row?.payload.testRecordOwnerUnionId, owner, `${table}: linked test record escaped its persistent scope`)
}

const edges: Array<{ name: string; parent: Table; child: Table; link: string; external?: boolean; quote?: boolean }> = [
  { name: 'quote to production', parent: 'quotes', child: 'production_orders', link: 'quote_id' },
  { name: 'production to copy', parent: 'production_orders', child: 'production_orders', link: 'source_production_order_id' },
  { name: 'production to labor', parent: 'production_orders', child: 'production_quotes', link: 'production_order_id' },
  { name: 'external production to labor', parent: 'production_orders', child: 'production_quotes', link: 'production_record_id', external: true },
  { name: 'labor to copy', parent: 'production_quotes', child: 'production_quotes', link: 'source_production_quote_id' },
  { name: 'related quote to labor', parent: 'quotes', child: 'production_quotes', link: 'payload', external: true, quote: true },
]

for (const edge of edges) {
  for (const first of ['child', 'source'] as const) {
    test(`${edge.name}: ${first}-first overlapping commits never leave an unmarked child`, isolated, async t => {
      const f = await fixture(t)
      const source = randomUUID(), child = randomUUID(), external = `rec_${randomUUID()}`
      const columns = edge.external ? '(id,feishu_record_id)' : '(id)'
      await f.admin.query(`INSERT INTO ${edge.parent}${columns} VALUES(${edge.external ? '$1,$2' : '$1'})`,
        edge.external ? [source, external] : [source])
      const insert = () => f.a.query(`INSERT INTO ${edge.child}(id,${edge.link}) VALUES($1,$2)`,
        [child, edge.quote ? { fields: { 关联报价ID: [{ text: external }], SKU: '0' } } : edge.external ? external : source])
      const mark = () => f.b.query(`UPDATE ${edge.parent} SET payload=payload||$2::jsonb WHERE id=$1`,
        [source, { testRecordOwnerUnionId: owner }])
      await f.a.query(begin)
      await f.b.query(begin)
      if (first === 'child') {
        await insert()
        const update = pending(mark())
        const state = await blockedOrFinished(f.observer, f.bPid, f.aPid, update)
        if (state === 'finished') await f.b.query('COMMIT')
        await f.a.query('COMMIT')
        await update.result
        if (state === 'blocked') await f.b.query('COMMIT')
      } else {
        await mark()
        const create = pending(insert())
        const state = await blockedOrFinished(f.observer, f.aPid, f.bPid, create)
        // In the old implementation both transactions could commit without
        // ever observing one another. Preserve that exact failing interleave.
        await f.b.query('COMMIT')
        await create.result
        await f.a.query('COMMIT')
        t.diagnostic(`insert ${state === 'blocked' ? 'waited for the exact source row' : 'finished before source commit'}`)
      }
      await marked(f.observer, edge.parent, source)
      await marked(f.observer, edge.child, child)
      await noOutbound(f.observer)
    })
  }
}

for (const external of [false, true]) {
  test(`already marked labor propagates when its ${external ? 'external' : 'local'} production association changes`, isolated, async t => {
    const f = await fixture(t)
    const oldOrder = randomUUID(), newOrder = randomUUID(), labor = randomUUID()
    const oldExternal = `rec_${randomUUID()}`, newExternal = `rec_${randomUUID()}`
    await f.admin.query('INSERT INTO production_orders(id,feishu_record_id,payload) VALUES($1,$2,$3),($4,$5,$6)',
      [oldOrder, oldExternal, { SKU: 'old' }, newOrder, newExternal, { SKU: 'new', 采购说明: '保留\n0' }])
    const link = external ? 'production_record_id' : 'production_order_id'
    await f.admin.query(`INSERT INTO production_quotes(id,${link},payload) VALUES($1,$2,$3)`,
      [labor, external ? oldExternal : oldOrder, { testRecordOwnerUnionId: owner, fields: { SKU: '0' } }])
    await marked(f.observer, 'production_orders', oldOrder)
    await f.a.query(begin)
    await f.a.query(`UPDATE production_quotes SET ${link}=$2 WHERE id=$1`, [labor, external ? newExternal : newOrder])
    await f.a.query('COMMIT')
    await marked(f.observer, 'production_quotes', labor)
    await marked(f.observer, 'production_orders', oldOrder)
    await marked(f.observer, 'production_orders', newOrder)
    assert.deepEqual((await f.observer.query('SELECT payload FROM production_orders WHERE id=$1', [newOrder])).rows[0].payload,
      { SKU: 'new', 采购说明: '保留\n0', testRecordOwnerUnionId: owner })
    await noOutbound(f.observer)
  })
}

for (const firstKind of ['production', 'labor'] as const) {
test(`${firstKind}-first opposite locks roll back the entire losing write and an explicit retry leaves no scope gap`, isolated, async t => {
  const f = await fixture(t)
  const production = randomUUID(), labor = randomUUID()
  await f.admin.query('INSERT INTO production_orders(id,payload) VALUES($1,$2)', [production, { SKU: '0', keep: '原生产资料' }])
  await f.admin.query('INSERT INTO production_quotes(id,production_order_id,payload) VALUES($1,$2,$3)',
    [labor, production, { fields: { SKU: '0' }, keep: '原工费资料' }])
  const beforeOrder = (await f.observer.query('SELECT to_jsonb(p) AS row FROM production_orders p WHERE id=$1', [production])).rows[0].row
  const beforeLabor = (await f.observer.query('SELECT to_jsonb(p) AS row FROM production_quotes p WHERE id=$1', [labor])).rows[0].row
  await f.a.query(begin)
  await f.b.query(begin)
  await f.a.query('SELECT id FROM production_orders WHERE id=$1 FOR UPDATE', [production])
  await f.b.query('SELECT id FROM production_quotes WHERE id=$1 FOR UPDATE', [labor])
  async function attempt(db: Client, kind: 'production' | 'labor') {
    try {
      await db.query('INSERT INTO attempt_receipts(label) VALUES($1)', [kind])
      const table = kind === 'production' ? 'production_orders' : 'production_quotes'
      const field = kind === 'production' ? 'handler_union_id' : 'effective_quoter_union_id'
      await db.query(`UPDATE ${table} SET ${field}=$2,payload=payload||$3::jsonb WHERE id=$1`,
        [kind === 'production' ? production : labor, owner, { businessNote: kind }])
      await db.query('COMMIT')
      return { kind, committed: true, code: '' }
    } catch (error) {
      await db.query('ROLLBACK')
      return { kind, committed: false, code: (error as { code?: string }).code ?? 'unknown' }
    }
  }
  const first = attempt(firstKind === 'production' ? f.a : f.b, firstKind)
  const waiting: Pending = { done: false, result: first.then(() => { waiting.done = true }) }
  assert.equal(await blockedOrFinished(f.observer,
    firstKind === 'production' ? f.aPid : f.bPid, firstKind === 'production' ? f.bPid : f.aPid, waiting), 'blocked')
  const outcomes = await Promise.all([first, attempt(firstKind === 'production' ? f.b : f.a,
    firstKind === 'production' ? 'labor' : 'production')])
  const failed = outcomes.filter(result => !result.committed)
  const successful = outcomes.filter(result => result.committed)
  assert.equal(failed.length, 1, 'The forced opposite lock order must expose a real failed transaction')
  assert.equal(failed[0].code, '40P01', 'Expected a PostgreSQL deadlock, not a timeout or an unrelated error')
  assert.equal(successful.length, 1)
  const winner = successful[0].kind
  const expectedOrder = { ...beforeOrder, payload: { ...beforeOrder.payload, testRecordOwnerUnionId: owner,
    ...(winner === 'production' ? { businessNote: 'production' } : {}) },
  ...(winner === 'production' ? { handler_union_id: owner } : {}) }
  const expectedLabor = { ...beforeLabor, payload: { ...beforeLabor.payload, testRecordOwnerUnionId: owner,
    ...(winner === 'labor' ? { businessNote: 'labor' } : {}) },
  ...(winner === 'labor' ? { effective_quoter_union_id: owner } : {}) }
  assert.deepEqual((await f.observer.query('SELECT to_jsonb(p) AS row FROM production_orders p WHERE id=$1', [production])).rows[0].row, expectedOrder)
  assert.deepEqual((await f.observer.query('SELECT to_jsonb(p) AS row FROM production_quotes p WHERE id=$1', [labor])).rows[0].row, expectedLabor)
  assert.deepEqual((await f.observer.query('SELECT label FROM attempt_receipts ORDER BY label')).rows, [{ label: winner }])
  await noOutbound(f.observer)
  const retry = failed[0].kind === 'production' ? f.a : f.b
  await retry.query(begin)
  assert.deepEqual(await attempt(retry, failed[0].kind), { kind: failed[0].kind, committed: true, code: '' })
  await marked(f.observer, 'production_orders', production)
  await marked(f.observer, 'production_quotes', labor)
  assert.deepEqual((await f.observer.query('SELECT label FROM attempt_receipts ORDER BY label')).rows,
    [{ label: 'labor' }, { label: 'production' }])
  assert.deepEqual((await f.observer.query('SELECT to_jsonb(p) AS row FROM production_orders p WHERE id=$1', [production])).rows[0].row,
    { ...expectedOrder, handler_union_id: owner, payload: { ...expectedOrder.payload, businessNote: 'production' } })
  assert.deepEqual((await f.observer.query('SELECT to_jsonb(p) AS row FROM production_quotes p WHERE id=$1', [labor])).rows[0].row,
    { ...expectedLabor, effective_quoter_union_id: owner, payload: { ...expectedLabor.payload, businessNote: 'labor' } })
  await noOutbound(f.observer)
  t.diagnostic(`deadlock victim: ${failed[0].kind}; rollback independently checked before explicit retry`)
})
}

test('an unrelated source can be marked while another business family holds source and child locks', isolated, async t => {
  const f = await fixture(t)
  const quote = randomUUID(), order = randomUUID(), other = randomUUID(), otherOrder = randomUUID()
  await f.admin.query('INSERT INTO quotes(id) VALUES($1),($2)', [quote, other])
  await f.admin.query('INSERT INTO production_orders(id,quote_id) VALUES($1,$2),($3,$4)', [order, quote, otherOrder, other])
  await f.a.query(begin)
  await f.a.query('SELECT id FROM quotes WHERE id=$1 FOR UPDATE', [quote])
  await f.a.query('SELECT id FROM production_orders WHERE id=$1 FOR UPDATE', [order])
  await f.a.query('UPDATE quotes SET payload=$2 WHERE id=$1',
    [quote, { businessNote: 'held source write', testRecordOwnerUnionId: owner }])
  await f.a.query('UPDATE production_orders SET payload=$2 WHERE id=$1', [order, { businessNote: 'held child write' }])
  await f.b.query(begin)
  await f.b.query('UPDATE quotes SET payload=$2 WHERE id=$1', [other, { testRecordOwnerUnionId: owner }])
  await f.b.query('COMMIT')
  await marked(f.observer, 'quotes', other)
  await marked(f.observer, 'production_orders', otherOrder)
  await f.a.query('ROLLBACK')
  assert.deepEqual((await f.observer.query('SELECT payload FROM production_orders WHERE id=$1', [order])).rows[0].payload, {})
  await noOutbound(f.observer)
})
