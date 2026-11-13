import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { TEST_RECORD_OWNER_UNION_ID as owner, isTestRecord } from '../../shared/test-records.js'
import { testRecordAccessibleSql, testRecordListSql } from './test-record-scope.js'

const isolated = { skip: !process.env.TEST_DATABASE_URL }
async function fixture(t: test.TestContext) {
  const db = new Client({ connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 5000 })
  await db.connect()
  t.after(() => db.end())
  await db.query(`SET search_path TO pg_temp;
    CREATE TEMP TABLE quotes(id uuid PRIMARY KEY,payload jsonb NOT NULL DEFAULT '{}',owner_id uuid,feishu_record_id text);
    CREATE TEMP TABLE production_orders(id uuid PRIMARY KEY,payload jsonb NOT NULL DEFAULT '{}',quote_id uuid,
      source_production_order_id uuid,salesperson_union_id text,handler_union_id text,feishu_record_id text);
    CREATE TEMP TABLE production_quotes(id uuid PRIMARY KEY,payload jsonb NOT NULL DEFAULT '{}',production_order_id uuid,
      production_record_id text,source_production_quote_id uuid,primary_quoter_union_id text,backup_quoter_union_id text,
      effective_quoter_union_id text,purchaser_union_id text,supplier_name text);
    CREATE TEMP TABLE supplier_contracts(id uuid PRIMARY KEY,production_quote_id uuid,payload jsonb DEFAULT '{}',
      deleted_at timestamptz,supplier_name text,owner_id uuid);
    CREATE TEMP TABLE labor_fee_confirmations(id uuid PRIMARY KEY,production_quote_id uuid,snapshot jsonb DEFAULT '{}');
    CREATE TEMP TABLE reference_records(id uuid PRIMARY KEY,category text,payload jsonb,deleted_at timestamptz);
    CREATE TEMP TABLE users(id uuid PRIMARY KEY,feishu_union_id text,name text);
    CREATE UNIQUE INDEX ON supplier_contracts(production_quote_id) WHERE deleted_at IS NULL;`)
  const qualify = (sql: string) => sql
    .replace(/\baibj_(trim_identity|test_person_matches|is_test_record|preserve_test_record|propagate_test_record|preserve_contract_workspace_deletion)\b/g, 'pg_temp.aibj_$1')
    .replace(/\b(supplier_roster_purchaser|apply_supplier_roster_purchaser)\b/g, 'pg_temp.$1')
  const roster = await readFile(new URL('../../db/migrations/098_supplier_roster_purchasers.sql', import.meta.url), 'utf8')
  await db.query(qualify(roster.slice(0, roster.indexOf('CREATE FUNCTION propagate_supplier_roster_purchaser'))))
  const sql = await readFile(new URL('../../db/migrations/127_test_record_isolation.sql', import.meta.url), 'utf8')
  // PostgreSQL never resolves unqualified function names through pg_temp.
  // Keep every test function connection-private as well as every table.
  await db.query(qualify(sql))
  return db
}

test('real triggers match all current responsible roles and preserve prior marks across clearing and broken payloads', isolated, async t => {
  const db = await fixture(t)
  for (const role of ['业务员', '跟单员', '报价员', '备份报价员', '采购员', '设计开发', '设计师', '负责人']) {
    for (const person of [
      [{ id: 'on_other' }, { id: owner, id_type: 'union_id' }],
      { users: [{ union_id: owner }] },
      JSON.stringify([{ id: owner }]),
      [{ id: `\t\n\u00a0${owner}\ufeff\r` }],
    ]) {
      const id = randomUUID()
      const payload = { fields: { [role]: person, SKU: '0', 生产要求: '保留\n原文字' } }
      const row = (await db.query('INSERT INTO quotes(id,payload) VALUES($1,$2) RETURNING *', [id, payload])).rows[0]
      assert.equal(isTestRecord(row), true)
      assert.equal(row.payload.testRecordOwnerUnionId, owner)
      assert.deepEqual(row.payload.fields, payload.fields)
      const cleared = (await db.query("UPDATE quotes SET payload='{\"fields\":{\"业务员\":[]}}' WHERE id=$1 RETURNING payload", [id])).rows[0]
      assert.equal(cleared.payload.testRecordOwnerUnionId, owner)
    }
  }
  for (const person of [null, '', '0', '黄彬琳', '{bad', { name: '黄彬琳' }, [{ id: owner, id_type: 'open_id' }]]) {
    const row = (await db.query('INSERT INTO quotes(id,payload) VALUES($1,$2) RETURNING *',
      [randomUUID(), { fields: { 业务员: person } }])).rows[0]
    assert.equal(row.payload.testRecordOwnerUnionId, undefined)
  }
  const imported = (await db.query('INSERT INTO quotes(id,owner_id,payload) VALUES($1,$2,$3) RETURNING *',
    [randomUUID(), randomUUID(), { importer: owner, fields: { 创建人: [{ id: owner }] } }])).rows[0]
  assert.equal(imported.payload.testRecordOwnerUnionId, undefined)
})

test('metadata-only marks preserve historical purchaser while real roster updates still assign and mark in one save', isolated, async t => {
  const db = await fixture(t)
  const po = randomUUID(), pq = randomUUID()
  const original = { supplier: '历史供应商', fields: { 采购员: null, SKU: '0' } }
  await db.query('INSERT INTO production_orders(id,payload) VALUES($1,$2)', [po, original])
  await db.query('INSERT INTO production_quotes(id,supplier_name,payload) VALUES($1,$2,$3)', [pq, '历史供应商', { fields: { 采购员: null } }])
  await db.query('INSERT INTO users VALUES($1,$2,$3)', [randomUUID(), owner, '本人'])
  await db.query('INSERT INTO reference_records(id,category,payload) VALUES($1,$2,$3)', [
    randomUUID(), '供应商花名册', { fields: { 供应商名称: '历史供应商', 采购员: owner } },
  ])
  await db.query('UPDATE production_orders SET payload=payload||$2::jsonb WHERE id=$1', [po, { testRecordOwnerUnionId: owner }])
  const marked = (await db.query('SELECT payload FROM production_orders WHERE id=$1', [po])).rows[0].payload
  assert.deepEqual(marked, { ...original, testRecordOwnerUnionId: owner })
  await db.query('UPDATE production_quotes SET payload=payload||$2::jsonb WHERE id=$1', [pq, { contractWorkspaceDeletion: { batchId: 'reviewed' } }])
  assert.equal((await db.query('SELECT purchaser_union_id FROM production_quotes WHERE id=$1', [pq])).rows[0].purchaser_union_id, null)
  // Explicit roster refresh keeps its prior business behavior.
  await db.query('UPDATE production_quotes SET payload=payload WHERE id=$1', [pq])
  const refreshed = (await db.query('SELECT * FROM production_quotes WHERE id=$1', [pq])).rows[0]
  assert.equal(refreshed.purchaser_union_id, owner)
  assert.equal(refreshed.payload.testRecordOwnerUnionId, owner)
})

test('a normal edit can replace historical scalar or array payloads without failing the roster metadata guard', isolated, async t => {
  const db = await fixture(t)
  for (const table of ['production_orders', 'production_quotes', 'supplier_contracts']) {
    for (const malformed of ['7', '["legacy"]', 'null']) {
      const id = randomUUID()
      await db.query(`INSERT INTO ${table}(id,payload) VALUES($1,$2::jsonb)`, [id, malformed])
      const payload = { fields: { SKU: '0', 生产要求: '修复后保留\n0' } }
      const changed = (await db.query(`UPDATE ${table} SET payload=$2 WHERE id=$1 RETURNING payload`, [id, payload])).rows[0]
      assert.deepEqual(changed.payload, payload, `${table}: historical ${malformed}`)
    }
  }
})

test('linked production and labor inherit marks, and marking a current quoter isolates its production record', isolated, async t => {
  const db = await fixture(t)
  const q = randomUUID(), po = randomUUID(), pq = randomUUID()
  await db.query('INSERT INTO quotes(id,payload) VALUES($1,$2)', [q, { fields: { 业务员: [{ id: owner }] } }])
  await db.query('INSERT INTO production_orders(id,quote_id) VALUES($1,$2)', [po, q])
  await db.query('INSERT INTO production_quotes(id,production_order_id) VALUES($1,$2)', [pq, po])
  for (const [table, id] of [['production_orders', po], ['production_quotes', pq]]) {
    assert.equal((await db.query(`SELECT payload FROM ${table} WHERE id=$1`, [id])).rows[0].payload.testRecordOwnerUnionId, owner)
  }
  const po2 = randomUUID(), pq2 = randomUUID()
  await db.query('INSERT INTO production_orders(id,payload) VALUES($1,$2)', [po2, { material: 'S925' }])
  await db.query('INSERT INTO production_quotes(id,production_order_id,backup_quoter_union_id) VALUES($1,$2,$3)', [pq2, po2, owner])
  assert.equal((await db.query('SELECT payload FROM production_orders WHERE id=$1', [po2])).rows[0].payload.testRecordOwnerUnionId, owner)
  await db.query("UPDATE production_quotes SET payload='{}',backup_quoter_union_id=NULL WHERE id=$1", [pq2])
  assert.equal((await db.query('SELECT payload FROM production_quotes WHERE id=$1', [pq2])).rows[0].payload.testRecordOwnerUnionId, owner)
  const po3 = randomUUID()
  await db.query('INSERT INTO production_orders(id) VALUES($1)', [po3])
  await db.query('UPDATE production_quotes SET production_order_id=$2 WHERE id=$1', [pq2, po3])
  assert.equal((await db.query('SELECT payload FROM production_orders WHERE id=$1', [po3])).rows[0].payload.testRecordOwnerUnionId, owner)
})

test('actual range SQL separates regular lists, owner tests and other administrators', isolated, async t => {
  const db = await fixture(t)
  const regular = randomUUID(), marked = randomUUID()
  await db.query('INSERT INTO quotes(id,payload) VALUES($1,$2),($3,$4)',
    [regular, { fields: { 业务员: [{ id: 'on_real' }] } }, marked, { fields: { 业务员: [{ id: owner }] } }])
  assert.deepEqual((await db.query(`SELECT q.id FROM quotes q WHERE ${testRecordListSql('q')} ORDER BY id`)).rows.map(row => row.id), [regular])
  assert.deepEqual((await db.query(`SELECT q.id FROM quotes q WHERE ${testRecordListSql('q', 'test')}`)).rows.map(row => row.id), [marked])
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM quotes q WHERE ${testRecordAccessibleSql('q', owner)}`)).rows[0].n, 2)
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM quotes q WHERE ${testRecordAccessibleSql('q', 'on_other_super_admin')}`)).rows[0].n, 1)
})

test('contract tombstone survives inbound payload replacement and prevents recreated local contracts without deleting labor', isolated, async t => {
  const db = await fixture(t)
  const pq = randomUUID(), contract = randomUUID()
  await db.query('INSERT INTO production_quotes(id) VALUES($1)', [pq])
  await db.query('INSERT INTO supplier_contracts(id,production_quote_id) VALUES($1,$2)', [contract, pq])
  const before = (await db.query('SELECT * FROM supplier_contracts')).rows
  await db.query('BEGIN')
  await db.query('UPDATE production_quotes SET payload=$2 WHERE id=$1',
    [pq, { contractWorkspaceDeletion: { batchId: 'bounded-test', at: '2026-11-13T08:00:00Z' } }])
  await db.query('UPDATE supplier_contracts SET deleted_at=now() WHERE id=$1', [contract])
  await db.query("UPDATE production_quotes SET payload='{\"fields\":{\"SKU\":\"保留\"}}' WHERE id=$1", [pq])
  assert.equal((await db.query('SELECT payload FROM production_quotes WHERE id=$1', [pq])).rows[0].payload.contractWorkspaceDeletion.batchId, 'bounded-test')
  assert.equal((await db.query('INSERT INTO supplier_contracts(id,production_quote_id) VALUES($1,$2) RETURNING id', [randomUUID(), pq])).rowCount, 0)
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM supplier_contracts')).rows[0].n, 1)
  await db.query('UPDATE supplier_contracts SET deleted_at=NULL WHERE id=$1', [contract])
  assert.ok((await db.query('SELECT deleted_at FROM supplier_contracts WHERE id=$1', [contract])).rows[0].deleted_at)
  await db.query('ROLLBACK')
  assert.deepEqual((await db.query('SELECT * FROM supplier_contracts')).rows, before)
  assert.deepEqual((await db.query('SELECT payload FROM production_quotes WHERE id=$1', [pq])).rows[0].payload, {})
})
