import assert from 'node:assert/strict'
import console from 'node:console'
import process from 'node:process'
import { URL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { Client } from 'pg'

// This verifier must never connect to the configured business database.
const url = new URL(process.env.AIBJ_SUPPLIER_IDENTITY_TEST_DATABASE_URL ?? 'postgresql://invalid/invalid')
const testMarker = process.env.AIBJ_SUPPLIER_IDENTITY_TEST_MARKER
if (process.env.AIBJ_TEST_MODE !== '1' || process.env.NODE_ENV !== 'test' || url.hostname !== '127.0.0.1'
  || !/^\/aibj_ci_[a-f0-9]+$/.test(url.pathname) || !testMarker || !/^[0-9a-f-]{36}$/.test(testMarker)) {
  throw new Error('Explicit owned loopback test database and provisioned marker required')
}
const client = new Client({ connectionString: url.toString() })
const schema = `supplier_identity_${randomUUID().replaceAll('-', '')}`
let schemaCreated = false
const migration = '135_supplier_permanent_identity.sql'
const testOwner = 'on_e9362053db85b48d80c567124032c039'
const checks = []
const query = (sql, args) => client.query(sql, args)
const first = async (sql, args) => (await query(sql, args)).rows[0]
const payload = (name, buyer = null) => ({ fields: { 供应商名称: name, 采购员: buyer } })
const roster = async (name, buyer = null, deleted = false) => first(`INSERT INTO reference_records
  (category, business_id, payload, deleted_at) VALUES ('供应商花名册', $1, $2, CASE WHEN $3 THEN now() END) RETURNING *`,
[String(randomUUID()), payload(name, buyer), deleted])
const po = async (name, extra = {}) => first('INSERT INTO production_orders(payload) VALUES($1) RETURNING *', [{ supplier: name, ...extra }])
const pq = async (name, extra = {}) => first(`INSERT INTO production_quotes(source_base_token,source_table_id,supplier_name,payload)
  VALUES('local','production_orders',$1,$2) RETURNING *`, [name, extra])
const contract = async (name, quoteId) => first(`INSERT INTO supplier_contracts(supplier_name,production_quote_id,payload)
  VALUES($1,$2,'{"fields":{"数量":3}}') RETURNING *`, [name, quoteId])
const snapshots = async () => {
  const result = {}
  for (const table of ['production_orders', 'production_quotes', 'supplier_contracts', 'labor_fee_confirmations']) {
    result[table] = (await query(`SELECT to_jsonb(t)-'supplier_code' AS row FROM ${table} t ORDER BY id`)).rows
  }
  return result
}
async function reject(sql, args, pattern = /supplier_/i) {
  await assert.rejects(query(sql, args), pattern)
}
try {
  await client.connect()
  const marker = await first('SELECT marker FROM public.aibj_isolated_supplier_test_marker WHERE marker=$1', [testMarker])
  if (marker?.marker !== testMarker) throw new Error('Owned test database marker mismatch')
  await query(`CREATE SCHEMA "${schema}"`)
  schemaCreated = true
  await query(`SET search_path TO "${schema}", public`)
  await query("SET statement_timeout = '20s'")
  for (const file of (await readdir('db/migrations')).filter((file) => file.endsWith('.sql') && file < migration).sort()) {
    await query(await readFile(`db/migrations/${file}`, 'utf8'))
  }
  const alice = 'on_identity_alice'
  await query("INSERT INTO users(feishu_union_id,name) VALUES($1,'Alice'),($2,'Owner')", [alice, testOwner])
  const unique = await roster('唯一供应商', alice)
  const gone = await roster('已删供应商', alice, true)
  const dupe1 = await roster('同名', alice)
  const dupe2 = await roster('同名', alice)
  const recycledOld = await roster('复用名称', alice, true)
  const recycledNew = await roster('复用名称', alice)
  const blank = await roster('', null)
  const order = await po('唯一供应商', { historical: 'keep', purchaserUnionId: alice })
  const quote = await pq('唯一供应商', { fields: { 工费: 0, 数量: 12 } })
  const issued = await contract('唯一供应商', quote.id)
  await query("UPDATE supplier_contracts SET status='已下发',final_amount=123.45,version=8,deleted_at=now() WHERE id=$1", [issued.id])
  await query('INSERT INTO labor_fee_confirmations(production_quote_id,snapshot) VALUES($1,$2)',
    [quote.id, { fields: { 采购员: [], 最终价格: 0 } }])
  await po('同名'); await pq('同名'); await po('复用名称'); await pq('不存在'); await po('已删供应商')
  // Roster batch suppresses propagation before migration, leaving a genuinely stale historic buyer.
  await query('BEGIN')
  await query("SET LOCAL aibj.supplier_roster_batch='true'")
  await query('UPDATE reference_records SET payload=$2 WHERE id=$1', [unique.id, payload('唯一供应商', testOwner)])
  await query('COMMIT')
  const before = await snapshots()
  const beforeRoster = (await query("SELECT id, to_jsonb(r) AS row FROM reference_records r ORDER BY id")).rows
  await query(await readFile(`db/migrations/${migration}`, 'utf8'))
  assert.deepEqual(await snapshots(), before, 'code-only migration must preserve all historic attributes and snapshots')
  const afterRoster = (await query("SELECT id, (to_jsonb(r)-'supplier_code') || jsonb_build_object('payload', r.payload #- '{fields,供应商唯一编号}') AS row FROM reference_records r ORDER BY id")).rows
  assert.deepEqual(afterRoster, beforeRoster)
  const allRoster = (await query("SELECT * FROM reference_records WHERE category='供应商花名册'")).rows
  assert.equal(allRoster.length, 7)
  assert.equal(new Set(allRoster.map((row) => row.supplier_code)).size, 7)
  for (const row of allRoster) assert.match(row.supplier_code, /^SUP-\d{5,}$/)
  const code = (id) => allRoster.find((row) => row.id === id).supplier_code
  assert.equal(code(unique.id), 'SUP-00001') // Backfill ordering is explicitly deterministic below.
  assert.notEqual(code(dupe1.id), code(dupe2.id))
  assert.ok(code(gone.id))
  assert.equal((await first('SELECT count(*)::int AS n FROM supplier_name_history WHERE supplier_code=$1', [code(blank.id)])).n, 0)
  assert.notEqual(code(recycledOld.id), code(recycledNew.id))
  assert.equal((await first('SELECT supplier_code FROM production_orders WHERE id=$1', [order.id])).supplier_code, code(unique.id))
  assert.equal((await first("SELECT supplier_code FROM production_orders WHERE payload->>'supplier'='同名'")).supplier_code, null)
  assert.equal((await first("SELECT supplier_code FROM production_orders WHERE payload->>'supplier'='复用名称'")).supplier_code, null)
  checks.push('full 001-135 migration; all business attributes and histories unchanged; deleted and duplicate identities distinct; ambiguity unlinked')

  const newRoster = await roster('新供应商', alice)
  const newOrder = await po('新供应商')
  assert.equal(newOrder.supplier_code, newRoster.supplier_code)
  assert.equal(newRoster.payload.fields.供应商唯一编号, newRoster.supplier_code)
  await reject('UPDATE reference_records SET payload=jsonb_set(payload,\'{fields,供应商唯一编号}\',\'"SUP-99999"\') WHERE id=$1', [newRoster.id], /mirror_immutable/)
  await reject('UPDATE reference_records SET payload=jsonb_set(payload,\'{fields,供应商唯一编号}\',\'null\') WHERE id=$1', [newRoster.id], /mirror_immutable/)
  await reject('UPDATE reference_records SET payload=jsonb_set(payload,\'{fields,供应商唯一编号}\',\'""\') WHERE id=$1', [newRoster.id], /mirror_immutable/)
  await query('UPDATE reference_records SET payload=payload #- \'{fields,供应商唯一编号}\' WHERE id=$1', [newRoster.id])
  assert.equal((await first('SELECT payload FROM reference_records WHERE id=$1', [newRoster.id])).payload.fields.供应商唯一编号, newRoster.supplier_code)
  const newQuote = await pq('新供应商')
  const newContract = await contract('新供应商', newQuote.id)
  assert.equal(newQuote.supplier_code, newRoster.supplier_code)
  assert.equal(newContract.supplier_code, newRoster.supplier_code)
  await query('UPDATE reference_records SET payload=$2 WHERE id=$1', [newRoster.id, payload('新名供应商', alice)])
  assert.equal((await first('SELECT supplier_code FROM reference_records WHERE id=$1', [newRoster.id])).supplier_code, newRoster.supplier_code)
  assert.equal((await po('新供应商')).supplier_code, newRoster.supplier_code)
  assert.equal((await po('新名供应商')).supplier_code, newRoster.supplier_code)
  assert.equal((await first('SELECT supplier_code FROM production_quotes WHERE id=$1', [newQuote.id])).supplier_code, newRoster.supplier_code)
  assert.equal((await first('SELECT count(*)::int AS n FROM supplier_name_history WHERE supplier_code=$1', [newRoster.supplier_code])).n, 2)
  checks.push('old insert paths; rename identity stable; old and new names link; contracts and labor preserve exact linkage')

  // Explicit code-only switch runs real buyer/test/provenance checks; bookkeeping guard cannot exempt it.
  await query('UPDATE production_orders SET supplier_code=$2 WHERE id=$1', [newOrder.id, code(unique.id)])
  const switched = await first('SELECT * FROM production_orders WHERE id=$1', [newOrder.id])
  assert.equal(switched.payload.supplier, '唯一供应商')
  assert.equal(switched.payload.purchaserUnionId, testOwner)
  assert.equal(switched.payload.testRecordOwnerUnionId, testOwner)
  await query('UPDATE production_quotes SET supplier_code=$2 WHERE id=$1', [newQuote.id, code(unique.id)])
  assert.equal((await first('SELECT payload FROM production_quotes WHERE id=$1', [newQuote.id])).payload.testRecordOwnerUnionId, testOwner)
  await query('UPDATE supplier_contracts SET supplier_code=$2 WHERE id=$1', [newContract.id, code(unique.id)])
  assert.equal((await first('SELECT supplier_name FROM supplier_contracts WHERE id=$1', [newContract.id])).supplier_name, '唯一供应商')
  await query("UPDATE production_orders SET payload=jsonb_set(payload,'{supplier}','\"新名供应商\"') WHERE id=$1", [newOrder.id])
  const changed = await first('SELECT * FROM production_orders WHERE id=$1', [newOrder.id])
  assert.equal(changed.supplier_code, newRoster.supplier_code)
  assert.equal(changed.payload.testRecordOwnerUnionId, testOwner, 'sticky test mark survives reassignment')
  await query("UPDATE production_quotes SET supplier_name='同名' WHERE id=$1", [newQuote.id])
  assert.equal((await first('SELECT supplier_code FROM production_quotes WHERE id=$1', [newQuote.id])).supplier_code, null)
  await query('UPDATE production_quotes SET supplier_code=$2 WHERE id=$1', [newQuote.id, code(dupe2.id)])
  assert.equal((await first('SELECT supplier_code FROM production_quotes WHERE id=$1', [newQuote.id])).supplier_code, code(dupe2.id))
  await reject('UPDATE production_orders SET supplier_code=$2,payload=jsonb_set(payload,\'{supplier}\',\'"不存在"\') WHERE id=$1', [newOrder.id, code(unique.id)], /supplier_identity_name_mismatch/)
  await reject('UPDATE production_orders SET supplier_code=$2 WHERE id=$1', [newOrder.id, 'SUP-9999999999'], /supplier_identity_unknown/)
  checks.push('code-only real switches update names and buyers; ordinary name switch updates code; ambiguous explicit selection; mismatch rejected; sticky isolation')

  // Code-link bookkeeping accompanied by ANY business change must not bypass 127/129/133.
  const lateRoster = await roster('迟到供应商', alice)
  const late = await po('未知迟到')
  await query('UPDATE production_orders SET supplier_code=$2,payload=$3 WHERE id=$1', [late.id, lateRoster.supplier_code,
    { supplier: '迟到供应商', salespersonUnionId: testOwner }])
  assert.equal((await first('SELECT payload FROM production_orders WHERE id=$1', [late.id])).payload.testRecordOwnerUnionId, testOwner)
  // An existing unlinked historical row receives only an isolation mark, retaining its buyer.
  const historicalUnknown = await po('后补名册', { purchaserUnionId: alice })
  await query('BEGIN')
  await query("SET LOCAL aibj.supplier_roster_batch='true'")
  await roster('后补名册', testOwner)
  await query('COMMIT')
  await query("UPDATE production_orders SET payload=payload || jsonb_build_object('testRecordOwnerUnionId',$2::text) WHERE id=$1", [historicalUnknown.id, testOwner])
  const markedHistorical = await first('SELECT * FROM production_orders WHERE id=$1', [historicalUnknown.id])
  assert.equal(markedHistorical.payload.purchaserUnionId, alice)
  assert.equal(markedHistorical.supplier_code, null)
  await query('UPDATE production_orders SET payload=payload WHERE id=$1', [historicalUnknown.id])
  assert.equal((await first('SELECT payload FROM production_orders WHERE id=$1', [historicalUnknown.id])).payload.purchaserUnionId, testOwner)
  // Existing persisted test history is not removed by code-only bookkeeping.
  assert.equal((await first('SELECT payload FROM production_orders WHERE id=$1', [switched.id])).payload.testRecordOwnerUnionId, testOwner)
  checks.push('metadata guard never suppresses true business ownership changes')

  const explicitOrder = await first('INSERT INTO production_orders(supplier_code,payload) VALUES($1,$2) RETURNING *',
    [code(dupe1.id), { supplier: '同名' }])
  const inheritedQuote = await first(`INSERT INTO production_quotes(source_base_token,source_table_id,supplier_name,production_order_id)
    VALUES('local','production_orders','同名',$1) RETURNING *`, [explicitOrder.id])
  assert.equal(inheritedQuote.supplier_code, code(dupe1.id))
  const inheritedContract = await contract('同名', inheritedQuote.id)
  assert.equal(inheritedContract.supplier_code, code(dupe1.id))
  const differentSource = await first('INSERT INTO production_quotes(source_base_token,source_table_id,supplier_name,supplier_code) VALUES(\'local\',\'production_orders\',\'同名\',$1) RETURNING *', [code(dupe2.id)])
  const conflictSource = await first(`INSERT INTO production_quotes(source_base_token,source_table_id,supplier_name,production_order_id,source_production_quote_id)
    VALUES('local','production_orders','同名',$1,$2) RETURNING *`, [explicitOrder.id, differentSource.id])
  assert.equal(conflictSource.supplier_code, null)
  const inheritedLegacyContract = await first(`INSERT INTO supplier_contracts(supplier_name,production_quote_id) VALUES('同名',$1) RETURNING *`, [conflictSource.id])
  assert.equal(inheritedLegacyContract.supplier_code, null)
  await query('UPDATE supplier_contracts SET production_quote_id=$2 WHERE id=$1', [inheritedLegacyContract.id, differentSource.id])
  assert.equal((await first('SELECT supplier_code FROM supplier_contracts WHERE id=$1', [inheritedLegacyContract.id])).supplier_code, code(dupe2.id))
  await reject(`INSERT INTO supplier_contracts(supplier_name,production_quote_id,supplier_code) VALUES('同名',$1,$2)`, [differentSource.id, code(dupe1.id)], /supplier_contract_identity_mismatch/)
  const unrelatedQuote = await pq('新名供应商')
  const unrelatedSource = await first(`INSERT INTO supplier_contracts(supplier_name,production_quote_id) VALUES('新名供应商',$1) RETURNING *`, [unrelatedQuote.id])
  assert.equal(unrelatedSource.supplier_code, newRoster.supplier_code)
  await reject('UPDATE supplier_contracts SET supplier_code=$2 WHERE id=$1', [unrelatedSource.id, code(dupe1.id)], /supplier_contract_identity_mismatch/)
  checks.push('exact source identity inherited through order/labor/contract; conflicting sources unresolved; contract cannot diverge from exact linked quote')
  await query('BEGIN')
  await query("SET LOCAL aibj.supplier_roster_batch='true'")
  await query('UPDATE reference_records SET payload=$2 WHERE id=$1', [dupe2.id, payload('同名', testOwner)])
  await query('COMMIT')
  assert.equal(inheritedQuote.payload.testRecordOwnerUnionId, undefined)
  await query('UPDATE production_quotes SET supplier_code=$2 WHERE id=$1', [inheritedQuote.id, code(dupe2.id)])
  const sameNameSwitch = await first('SELECT * FROM production_quotes WHERE id=$1', [inheritedQuote.id])
  assert.equal(sameNameSwitch.supplier_name, '同名')
  assert.equal(sameNameSwitch.purchaser_union_id, testOwner)
  assert.equal(sameNameSwitch.payload.testRecordOwnerUnionId, testOwner)
  checks.push('exact source identity inherited through order/labor/contract; conflicting sources unresolved; different supplier never inherited; same-name code switch rechecks buyer/test scope')

  await reject('UPDATE supplier_identities SET source_roster_id=$1 WHERE supplier_code=$2', [randomUUID(), newRoster.supplier_code], /immutable/)
  await reject('DELETE FROM supplier_identities WHERE supplier_code=$1', [newRoster.supplier_code], /immutable/)
  await reject('DELETE FROM supplier_name_history WHERE supplier_code=$1', [newRoster.supplier_code], /immutable/)
  await reject('TRUNCATE supplier_identities CASCADE', [], /immutable/)
  await reject('UPDATE reference_records SET supplier_code=$2 WHERE id=$1', [newRoster.id, code(unique.id)], /immutable/)
  await reject("UPDATE reference_records SET category='其他' WHERE id=$1", [newRoster.id], /immutable/)
  const disposable = await roster('物理删除', alice)
  await query('DELETE FROM reference_records WHERE id=$1', [disposable.id])
  await reject(`INSERT INTO reference_records(id,category,business_id,payload) VALUES($1,'供应商花名册','999999',$2)`, [disposable.id, payload('复用物理UUID', alice)], /supplier_roster_identity_retired/)
  const upsertTarget = await roster('保留原记录', alice)
  const upsert = await first(`INSERT INTO reference_records(id,category,business_id,payload) VALUES($1,'供应商花名册','upsert-existing',$2)
    ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload RETURNING supplier_code`, [upsertTarget.id, payload('同一记录upsert', alice)])
  assert.equal(upsert.supplier_code, upsertTarget.supplier_code)
  const nextDisposable = await roster('另一物理删除', alice)
  await query('DELETE FROM reference_records WHERE id=$1', [nextDisposable.id])
  const newIdentity = await roster('物理删除', alice)
  assert.notEqual(newIdentity.supplier_code, disposable.supplier_code)
  assert.equal((await first('SELECT supplier_code FROM supplier_identities WHERE source_roster_id=$1', [disposable.id])).supplier_code, disposable.supplier_code)
  assert.equal((await first("SELECT aibj_supplier_code_for_name('物理删除') AS code")).code, null)
  const concurrentDelete = await roster('并发退役', alice)
  const deleter = new Client({ connectionString: url.toString() })
  const inserter = new Client({ connectionString: url.toString() })
  try {
    await Promise.all([deleter.connect(), inserter.connect()])
    await Promise.all([deleter.query(`SET search_path TO "${schema}", public`), inserter.query(`SET search_path TO "${schema}", public`)] )
    await deleter.query('BEGIN')
    await deleter.query('DELETE FROM reference_records WHERE id=$1', [concurrentDelete.id])
    const concurrentInsert = inserter.query(`INSERT INTO reference_records(id,category,business_id,payload)
      VALUES($1,'供应商花名册','concurrent-recreate',$2)`, [concurrentDelete.id, payload('并发重建', alice)])
    let waiting = false
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const state = await client.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
        AND wait_event_type='Lock' AND query LIKE 'INSERT INTO reference_records(id,category,business_id,payload)%' LIMIT 1`)
      if (state.rowCount) { waiting = true; break }
      await client.query('SELECT pg_sleep(0.02)')
    }
    assert.equal(waiting, true, 'same UUID insert must wait on uncommitted delete row key-share lock')
    await deleter.query('COMMIT')
    await assert.rejects(concurrentInsert, /supplier_roster_identity_retired/)
    assert.equal((await first('SELECT supplier_code FROM supplier_identities WHERE source_roster_id=$1', [concurrentDelete.id])).supplier_code, concurrentDelete.supplier_code)
  } finally {
    await deleter.query('ROLLBACK').catch(() => undefined)
    await Promise.all([deleter.end(), inserter.end()])
  }
  checks.push('concurrent delete/reinsert of same UUID serializes and cannot reclaim retired supplier identity')
  checks.push('registry and aliases append-only; physical deletion leaves tombstone; recreated name distinct; no code reuse')

  await query('BEGIN')
  const rollbackRoster = await roster('回滚供应商')
  await query('ROLLBACK')
  const afterRollback = await roster('回滚后供应商')
  assert.notEqual(rollbackRoster.supplier_code, afterRollback.supplier_code)
  const peers = Array.from({ length: 4 }, () => new Client({ connectionString: url.toString() }))
  try {
    await Promise.all(peers.map(async (peer) => { await peer.connect(); await peer.query(`SET search_path TO "${schema}", public`) }))
    const inserted = await Promise.all(peers.map((peer, index) => peer.query(`INSERT INTO reference_records(category,business_id,payload)
      VALUES('供应商花名册',$1,$2) RETURNING supplier_code`, [randomUUID(), payload(`并发${index}`)])))
    assert.equal(new Set(inserted.map((result) => result.rows[0].supplier_code)).size, 4)
  } finally { await Promise.all(peers.map((peer) => peer.end())) }
  checks.push('rollback gaps never recycled; concurrent allocator globally unique')
  // Exercise real save/create entry points against the fully migrated independent schema.
  const { Pool } = await import('pg')
  const { createReferenceDataRecord, updateReferenceDataRecord } = await import('../api/src/reference-data-write.ts')
  const pool = new Pool({ connectionString: url.toString(), options: `-c search_path=${schema},public`, max: 3 })
  try {
    const actor = { userId: null, unionId: alice }
    const created = await createReferenceDataRecord(pool, { category: '供应商花名册', actor,
      fields: { 供应商名称: 'API创建', 采购员: alice, 货期: '7' } })
    const createdDb = await first('SELECT * FROM reference_records WHERE id=$1', [created.id])
    assert.equal(created.values.供应商唯一编号, createdDb.supplier_code)
    const updated = await updateReferenceDataRecord(pool, { category: '供应商花名册', id: created.id,
      sourceVersion: created.sourceVersion, actor, fields: { 供应商名称: 'API改名', 货期: '8' } })
    assert.equal(updated.values.供应商唯一编号, createdDb.supplier_code)
    assert.equal((await first("SELECT count(*)::int AS n FROM supplier_name_history WHERE supplier_code=$1", [createdDb.supplier_code])).n, 2)
    const audit = await first("SELECT after_value FROM audit_logs WHERE entity_id=$1 AND action='reference.update' ORDER BY created_at DESC LIMIT 1", [created.id])
    assert.equal(audit.after_value.fields.供应商唯一编号, createdDb.supplier_code)
    await assert.rejects(updateReferenceDataRecord(pool, { category: '供应商花名册', id: created.id,
      sourceVersion: updated.sourceVersion, actor, fields: { 供应商唯一编号: 'SUP-99999' } }), /supplier.*immutable|supplier.*readonly|supplier.*unchanged/i)
    await assert.rejects(createReferenceDataRecord(pool, { category: '供应商花名册', actor,
      fields: { 供应商名称: 'API创建', 采购员: alice } }), /supplier.*duplicate/i)
    checks.push('actual API create/save return persisted code; rename and audit retain code; caller tamper and historical duplicate rejected')
  } finally { await pool.end() }

  console.info(JSON.stringify({ ok: true, migration, checks }))
} finally {
  await query('ROLLBACK').catch(() => undefined)
  if (schemaCreated) await query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined)
  await client.end().catch(() => undefined)
}
