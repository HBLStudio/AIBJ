import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { Client } from 'pg'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'

const isolated = { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 }
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED'
let migrations: string[] | undefined
type Pending = { done: boolean; result: Promise<void> }
const provenance = (id: unknown) => ({ source: { design_sample_match: { production_quote_id: id } } })

async function fixture(t: test.TestContext) {
  const schema = `test_record_sample_${randomUUID().replaceAll('-', '')}`
  assert.match(schema, /^test_record_sample_[a-f0-9]{32}$/)
  const connections: Client[] = []
  const admin = new Client({
    connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 5000,
    options: '-c search_path=pg_catalog -c statement_timeout=10000 -c lock_timeout=8000',
  })
  let created = false
  await admin.connect()
  t.after(async () => {
    const cleanup = await Promise.allSettled(connections.map(async db => {
      try { await db.query('ROLLBACK') } finally { await db.end() }
    }))
    try {
      if (created) {
        await admin.query('SET search_path TO pg_catalog')
        await admin.query(`DROP SCHEMA "${schema}" CASCADE`)
        assert.equal((await admin.query('SELECT to_regnamespace($1) AS ns', [schema])).rows[0].ns, null)
      }
    } finally { await admin.end() }
    for (const result of cleanup) if (result.status === 'rejected') throw result.reason
  })
  await admin.query(`CREATE SCHEMA "${schema}"`)
  created = true
  await admin.query(`SET search_path TO "${schema}",pg_catalog`)
  await admin.query(`
    CREATE TABLE quotes(id uuid PRIMARY KEY,payload jsonb NOT NULL DEFAULT '{}',owner_id uuid,feishu_record_id text);
    CREATE TABLE production_orders(id uuid PRIMARY KEY,payload jsonb NOT NULL DEFAULT '{}',
      quote_id uuid REFERENCES quotes(id),source_production_order_id uuid REFERENCES production_orders(id),
      salesperson_union_id text,handler_union_id text,feishu_record_id text);
    CREATE TABLE production_quotes(id uuid PRIMARY KEY,payload jsonb NOT NULL DEFAULT '{}',
      production_order_id uuid REFERENCES production_orders(id),production_record_id text,
      source_production_quote_id uuid REFERENCES production_quotes(id),primary_quoter_union_id text,
      backup_quoter_union_id text,effective_quoter_union_id text,purchaser_union_id text,supplier_name text);
    CREATE TABLE supplier_contracts(id uuid PRIMARY KEY,production_quote_id uuid REFERENCES production_quotes(id),
      payload jsonb NOT NULL DEFAULT '{}',deleted_at timestamptz,supplier_name text,owner_id uuid);
    CREATE TABLE labor_fee_confirmations(id uuid PRIMARY KEY,production_quote_id uuid,snapshot jsonb DEFAULT '{}');
    CREATE TABLE reference_records(id uuid PRIMARY KEY,category text,payload jsonb,deleted_at timestamptz);
    CREATE TABLE users(id uuid PRIMARY KEY,feishu_union_id text,name text);
  `)
  if (!migrations) {
    const roster = await readFile(new URL('../../db/migrations/098_supplier_roster_purchasers.sql', import.meta.url), 'utf8')
    migrations = [
      roster.slice(0, roster.indexOf('CREATE FUNCTION propagate_supplier_roster_purchaser')),
      await readFile(new URL('../../db/migrations/127_test_record_isolation.sql', import.meta.url), 'utf8'),
      await readFile(new URL('../../db/migrations/129_test_record_sample_provenance.sql', import.meta.url), 'utf8'),
    ]
  }
  for (const sql of migrations) await admin.query(sql)
  async function connect() {
    const db = new Client({
      connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 5000,
      options: `-c search_path=${schema},pg_catalog -c statement_timeout=10000 -c lock_timeout=8000`,
    })
    await db.connect()
    connections.push(db)
    assert.deepEqual((await db.query('SELECT current_schemas(false)::text[] AS schemas')).rows[0].schemas,
      [schema, 'pg_catalog'])
    return db
  }
  const a = await connect(), b = await connect(), observer = await connect()
  const pid = async (db: Client) => Number((await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
  return { admin, a, b, observer, aPid: await pid(a), bPid: await pid(b) }
}

async function payload(db: Client, id: string, table = 'production_quotes') {
  return (await db.query(`SELECT payload FROM ${table} WHERE id=$1`, [id])).rows[0].payload
}
async function mark(db: Client, id: string) {
  await db.query('UPDATE production_quotes SET payload=payload||$2::jsonb WHERE id=$1',
    [id, { testRecordOwnerUnionId: owner }])
}
function pending(operation: Promise<unknown>): Pending {
  const state = { done: false, result: Promise.resolve() } as Pending
  state.result = operation.then(() => { state.done = true }, error => { state.done = true; throw error })
  void state.result.catch(() => undefined)
  return state
}
async function blockedOrFinished(observer: Client, pid: number, blocker: number, operation: Pending) {
  const deadline = Date.now() + 6000
  while (Date.now() < deadline) {
    if (operation.done) { await operation.result; return 'finished' }
    if ((await observer.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS blocked',
      [pid, blocker])).rows[0].blocked) return 'blocked'
    await delay(10)
  }
  assert.fail('No real lock wait or completed operation was observed')
}

test('an explicit marked sample source marks its child and linked production without changing business values', isolated, async t => {
  const f = await fixture(t)
  const source = randomUUID(), child = randomUUID(), order = randomUUID()
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)',
    [source, { testRecordOwnerUnionId: owner, fields: { SKU: 'sample' } }])
  await f.admin.query('INSERT INTO production_orders(id,payload) VALUES($1,$2)',
    [order, { fields: { 采购员: null, 生产要求: '保留\n0' } }])
  const original = { ...provenance(source), fields: { SKU: 'bulk', 工费: 0, 采购员: null }, finalPrice: 0 }
  await f.a.query('INSERT INTO production_quotes(id,production_order_id,payload) VALUES($1,$2,$3)',
    [child, order, original])
  assert.deepEqual(await payload(f.observer, child), { ...original, testRecordOwnerUnionId: owner })
  assert.deepEqual(await payload(f.observer, order, 'production_orders'),
    { fields: { 采购员: null, 生产要求: '保留\n0' }, testRecordOwnerUnionId: owner })
  assert.equal((await f.observer.query('SELECT purchaser_union_id FROM production_quotes WHERE id=$1', [child])).rows[0].purchaser_union_id, null)
})

test('a later source mark traverses exact sample descendants and existing production links while preserving purchaser history', isolated, async t => {
  const f = await fixture(t)
  const source = randomUUID(), child = randomUUID(), grandchild = randomUUID(), order = randomUUID(), unrelated = randomUUID()
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2),($3,$2)',
    [source, { fields: { SKU: 'same', 工费: 0 } }, unrelated])
  await f.admin.query('INSERT INTO production_orders(id,payload) VALUES($1,$2)', [order, { supplier: '历史供应商', fields: { 采购员: null } }])
  const original = { ...provenance(source), fields: { SKU: 'same', 采购员: null, 工费: 0 } }
  await f.admin.query('INSERT INTO production_quotes(id,supplier_name,payload) VALUES($1,$2,$3)', [child, '历史供应商', original])
  await f.admin.query('INSERT INTO production_quotes(id,production_order_id,payload) VALUES($1,$2,$3)',
    [grandchild, order, { ...provenance(child), fields: { SKU: 'same' } }])
  // Install the roster after the historical null assignment, using the real 098 lookup.
  await f.admin.query('INSERT INTO users VALUES($1,$2,$3)', [randomUUID(), owner, '本人'])
  await f.admin.query('INSERT INTO reference_records VALUES($1,$2,$3,NULL)',
    [randomUUID(), '供应商花名册', { fields: { 供应商名称: '历史供应商', 采购员: owner } }])
  await mark(f.a, source)
  assert.deepEqual(await payload(f.observer, child), { ...original, testRecordOwnerUnionId: owner })
  assert.equal((await payload(f.observer, grandchild)).testRecordOwnerUnionId, owner)
  assert.deepEqual(await payload(f.observer, order, 'production_orders'),
    { supplier: '历史供应商', fields: { 采购员: null }, testRecordOwnerUnionId: owner })
  assert.deepEqual(await payload(f.observer, unrelated), { fields: { SKU: 'same', 工费: 0 } })
  assert.equal((await f.observer.query('SELECT purchaser_union_id FROM production_quotes WHERE id=$1', [child])).rows[0].purchaser_union_id, null)
})

test('reassignment and inbound payload replacement retain source and child marks after the sample link is removed', isolated, async t => {
  const f = await fixture(t)
  const source = randomUUID(), child = randomUUID()
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)', [source, { testRecordOwnerUnionId: owner }])
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)', [child, provenance(source)])
  assert.equal((await payload(f.observer, child)).testRecordOwnerUnionId, owner)
  for (const id of [source, child]) {
    await f.a.query('UPDATE production_quotes SET effective_quoter_union_id=$2,payload=$3 WHERE id=$1',
      [id, 'on_other', { fields: { SKU: '0', 工费: 0, 备注: '同步后保留' } }])
    assert.deepEqual(await payload(f.observer, id),
      { fields: { SKU: '0', 工费: 0, 备注: '同步后保留' }, testRecordOwnerUnionId: owner })
  }
})

test('changing an existing child to an exact marked source inherits without marking an unrelated former source', isolated, async t => {
  const f = await fixture(t)
  const former = randomUUID(), source = randomUUID(), child = randomUUID()
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2),($3,$4)',
    [former, { fields: { SKU: 'same' } }, source, { testRecordOwnerUnionId: owner }])
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)', [child, provenance(former)])
  const changed = { ...provenance(source.toUpperCase()), fields: { SKU: '0' } }
  await f.a.query('UPDATE production_quotes SET payload=$2 WHERE id=$1', [child, changed])
  assert.deepEqual(await payload(f.observer, child), { ...changed, testRecordOwnerUnionId: owner })
  assert.deepEqual(await payload(f.observer, former), { fields: { SKU: 'same' } })
})

test('only a real source id inherits; same SKU, malformed paths and missing sources stay regular', isolated, async t => {
  const f = await fixture(t)
  const source = randomUUID()
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)',
    [source, { testRecordOwnerUnionId: owner, fields: { SKU: 'same' } }])
  for (const value of [undefined, null, '', ' ', 'not-a-uuid', randomUUID(), 0, {}, [source]]) {
    const child = randomUUID(), original = { ...provenance(value), fields: { SKU: 'same', 工费: 0 } }
    await f.a.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)', [child, original])
    assert.deepEqual(await payload(f.observer, child), JSON.parse(JSON.stringify(original)))
  }
  const child = randomUUID()
  await f.a.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)', [child, { source: { production_quote_id: source }, fields: { SKU: 'same' } }])
  assert.equal((await payload(f.observer, child)).testRecordOwnerUnionId, undefined)
})

test('a later source mark recognizes the same UUID identity with uppercase spelling', isolated, async t => {
  const f = await fixture(t)
  const source = randomUUID(), child = randomUUID()
  await f.admin.query('INSERT INTO production_quotes(id) VALUES($1)', [source])
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)', [child, provenance(source.toUpperCase())])
  await mark(f.a, source)
  assert.equal((await payload(f.observer, child)).testRecordOwnerUnionId, owner)
})

for (const operation of ['insert', 'relink'] as const) {
  for (const first of ['child', 'source'] as const) {
    test(`sample ${operation}: ${first}-first overlapping commits leave no unmarked child`, isolated, async t => {
      const f = await fixture(t)
      const source = randomUUID(), child = randomUUID()
      await f.admin.query('INSERT INTO production_quotes(id) VALUES($1)', [source])
      if (operation === 'relink') await f.admin.query('INSERT INTO production_quotes(id) VALUES($1)', [child])
      const original = { ...provenance(source), fields: { SKU: '0', 工费: 0 } }
      const write = () => operation === 'insert'
        ? f.a.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2)', [child, original])
        : f.a.query('UPDATE production_quotes SET payload=$2 WHERE id=$1', [child, original])
      await f.a.query(begin)
      await f.b.query(begin)
      let state: string
      if (first === 'child') {
        await write()
        const marking = pending(mark(f.b, source))
        state = await blockedOrFinished(f.observer, f.bPid, f.aPid, marking)
        if (state === 'finished') await f.b.query('COMMIT')
        await f.a.query('COMMIT')
        await marking.result
        if (state === 'blocked') await f.b.query('COMMIT')
      } else {
        await mark(f.b, source)
        const writing = pending(write())
        state = await blockedOrFinished(f.observer, f.aPid, f.bPid, writing)
        await f.b.query('COMMIT')
        await writing.result
        await f.a.query('COMMIT')
      }
      assert.deepEqual(await payload(f.observer, child), { ...original, testRecordOwnerUnionId: owner })
      assert.equal(state, 'blocked', 'The exact source row must serialize overlapping inheritance')
    })
  }
}

test('unrelated sample families progress while a marked source and its child remain uncommitted', isolated, async t => {
  const f = await fixture(t)
  const source = randomUUID(), child = randomUUID(), other = randomUUID(), otherChild = randomUUID()
  await f.admin.query('INSERT INTO production_quotes(id) VALUES($1),($2)', [source, other])
  await f.admin.query('INSERT INTO production_quotes(id,payload) VALUES($1,$2),($3,$4)',
    [child, provenance(source), otherChild, provenance(other)])
  await f.a.query(begin)
  await mark(f.a, source)
  await f.b.query(begin)
  await mark(f.b, other)
  await f.b.query('COMMIT')
  assert.equal((await payload(f.observer, otherChild)).testRecordOwnerUnionId, owner)
  await f.a.query('ROLLBACK')
  assert.deepEqual(await payload(f.observer, source), {})
  assert.deepEqual(await payload(f.observer, child), provenance(source))
})
