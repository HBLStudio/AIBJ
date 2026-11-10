import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { Client } from 'pg'
import { PRODUCTION_WORKFLOW_STATUSES } from '../shared/production-order-workflow.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const client = new Client({ connectionString: process.env.DATABASE_URL })
const schema = `aibj_supplier_probe_${randomUUID().replaceAll('-', '')}`
const migration = '098_supplier_roster_purchasers.sql'
const alpha = 'on_supplier_probe_alpha'
const beta = 'on_supplier_probe_beta'
const contractStatuses = ['未下发', '已下发', '已变更', '已撤回']
const person = (id: string) => [{ id, id_type: 'union_id', name: id === alpha ? '甲' : '乙' }]
const rosterPayload = (id: string | null, name = '测试') => ({ fields: { 供应商名称: name, 采购员: id } })

async function purchaserState() {
  const result = await client.query(`
    SELECT po.workflow_status, po.payload AS production, pq.purchaser_union_id,
           pq.payload AS quote, c.owner_id, c.payload AS contract, c.status,
           c.final_amount, l.owner_id AS quoter_owner, l.snapshot
      FROM production_orders po
      JOIN production_quotes pq ON pq.production_order_id = po.id
      JOIN supplier_contracts c ON c.production_quote_id = pq.id
      JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
     WHERE pq.supplier_name = '测试' ORDER BY po.workflow_status`)
  return result.rows
}

async function assertPurchaser(id: string | null, ownerId: string | null, quoterId: string) {
  const rows = await purchaserState()
  assert.equal(rows.length, PRODUCTION_WORKFLOW_STATUSES.length)
  for (const row of rows) {
    assert.equal(row.production.purchaserUnionId, id)
    assert.equal(row.production.purchaserName, id === alpha ? '甲' : id === beta ? '乙' : null)
    assert.equal(row.purchaser_union_id, id)
    assert.deepEqual(row.quote.fields.采购员, id ? person(id) : [])
    assert.deepEqual(row.contract.fields.采购员, id ? person(id) : [])
    assert.deepEqual(row.snapshot.fields.采购员, id ? person(id) : [])
    assert.equal(row.owner_id, ownerId)
    assert.equal(row.quoter_owner, quoterId, 'quoter ownership must not change')
    assert.equal(row.final_amount, '123.45')
    assert.equal(row.quote.fields.工费, 123.45)
  }
  assert.deepEqual(rows.map((row) => row.workflow_status).sort(), [...PRODUCTION_WORKFLOW_STATUSES].sort())
  for (const row of rows) {
    const index = PRODUCTION_WORKFLOW_STATUSES.indexOf(row.workflow_status)
    assert.equal(row.status, contractStatuses[index % contractStatuses.length], 'contract status must not change')
  }
}

try {
  await client.connect()
  await client.query(`CREATE SCHEMA "${schema}"`)
  await client.query(`SET search_path TO "${schema}", public`)
  await client.query("SET statement_timeout = '30s'")
  for (const name of (await readdir('db/migrations')).filter((name) => name.endsWith('.sql') && name < migration).sort()) {
    await client.query(await readFile(`db/migrations/${name}`, 'utf8'))
  }
  // The shared workflow enum has expanded since the original 098 regression fixture.
  await client.query(await readFile('db/migrations/120_production_mold_confirmation_status.sql', 'utf8'))
  const users = await client.query<{ id: string }>(
    `INSERT INTO users (feishu_union_id, name) VALUES ($1, '甲'), ($2, '乙') RETURNING id`, [alpha, beta])
  const alphaId = users.rows[0]!.id
  const betaId = users.rows[1]!.id
  const roster = await client.query<{ id: string }>(
    `INSERT INTO reference_records (category, business_id, payload) VALUES ('供应商花名册', '1', $1) RETURNING id`,
    [rosterPayload(alpha)])
  const rosterId = roster.rows[0]!.id
  for (const [index, workflow] of PRODUCTION_WORKFLOW_STATUSES.entries()) {
    const contractStatus = contractStatuses[index % contractStatuses.length]
    const po = await client.query<{ id: string }>(
      `INSERT INTO production_orders (workflow_status, payload) VALUES ($1, $2) RETURNING id`,
      [workflow, { supplier: '测试', purchaserUnionId: alpha, purchaserName: '甲' }])
    const payload = { fields: { 供应商: '测试', 采购员: person(alpha), 工费: 123.45 } }
    const pq = await client.query<{ id: string }>(
      `INSERT INTO production_quotes (source_base_token, source_table_id, production_order_id,
         supplier_name, purchaser_union_id, payload, feishu_record_id) VALUES ($4, $5, $1, '测试', $2, $3, $6) RETURNING id`,
      [po.rows[0]!.id, alpha, payload, index % 2 ? 'feishu-probe' : 'local',
        index % 2 ? 'new-quote-probe' : 'production_orders', index % 2 ? `rec-probe-${index}` : null])
    await client.query(
      `INSERT INTO supplier_contracts (production_quote_id, supplier_name, status, owner_id, final_amount, payload)
       VALUES ($1, '测试', $2, $3, 123.45, $4)`, [pq.rows[0]!.id, contractStatus, alphaId, payload])
    await client.query(
      `INSERT INTO labor_fee_confirmations (production_quote_id, owner_id, snapshot) VALUES ($1, $2, $3)`,
      [pq.rows[0]!.id, alphaId, payload])
  }

  // Reproduce the original bug before the new migration: changing the roster leaves A assigned.
  await client.query('UPDATE reference_records SET payload = $2 WHERE id = $1', [rosterId, rosterPayload(beta)])
  await assertPurchaser(alpha, alphaId, alphaId)
  await client.query(await readFile(`db/migrations/${migration}`, 'utf8'))
  await assertPurchaser(beta, betaId, alphaId)

  // Same transaction, including pending local edits and inbound writes: all states follow immediately.
  await client.query('BEGIN')
  await client.query("UPDATE reference_records SET payload = $2, sync_status = 'pending' WHERE id = $1", [rosterId, rosterPayload(alpha)])
  await assertPurchaser(alpha, alphaId, alphaId)
  await client.query('ROLLBACK')
  await assertPurchaser(beta, betaId, alphaId)

  await client.query('UPDATE reference_records SET payload = $2 WHERE id = $1', [rosterId, rosterPayload(null)])
  await assertPurchaser(null, null, alphaId)
  // A later stale Feishu payload cannot restore the old purchaser, including a cleared assignment.
  await client.query(`UPDATE production_quotes SET purchaser_union_id = $1,
    payload = jsonb_set(payload, '{fields,采购员}', $2) WHERE supplier_name = '测试'`, [alpha, JSON.stringify(person(alpha))])
  await client.query(`UPDATE production_orders SET payload = payload || $1::jsonb`,
    [JSON.stringify({ purchaserUnionId: alpha, purchaserName: '甲' })])
  await client.query(`UPDATE supplier_contracts SET owner_id = $1,
    payload = jsonb_set(payload, '{fields,采购员}', $2)`, [alphaId, JSON.stringify(person(alpha))])
  await assertPurchaser(null, null, alphaId)

  await client.query('UPDATE reference_records SET payload = $2 WHERE id = $1', [rosterId, rosterPayload(beta)])
  await assertPurchaser(beta, betaId, alphaId)
  const visibility = await client.query<{ purchaser_union_id: string; count: string }>(
    `SELECT purchaser_union_id, COUNT(*)::text AS count FROM production_quotes GROUP BY purchaser_union_id`)
  assert.deepEqual(visibility.rows, [{ purchaser_union_id: beta, count: String(PRODUCTION_WORKFLOW_STATUSES.length) }])
  // Legacy snapshots may have an explicit null fields value instead of an object.
  const sparseQuote = await client.query<{ id: string; payload: { fields: { 采购员: unknown } } }>(
    `INSERT INTO production_quotes (source_base_token, source_table_id, supplier_name, payload)
     VALUES ('local', 'production_orders', '测试', '{"fields":null}') RETURNING id, payload`)
  assert.deepEqual(sparseQuote.rows[0]!.payload.fields.采购员, person(beta))
  const sparseContract = await client.query<{ payload: { fields: { 采购员: unknown } } }>(
    `INSERT INTO supplier_contracts (production_quote_id, supplier_name, payload)
     VALUES ($1, '测试', '{"fields":null}') RETURNING payload`, [sparseQuote.rows[0]!.id])
  assert.deepEqual(sparseContract.rows[0]!.payload.fields.采购员, person(beta))
  const sparseLabor = await client.query<{ snapshot: { fields: { 采购员: unknown } } }>(
    `INSERT INTO labor_fee_confirmations (production_quote_id, snapshot)
     VALUES ($1, '{"fields":null}') RETURNING snapshot`, [sparseQuote.rows[0]!.id])
  assert.deepEqual(sparseLabor.rows[0]!.snapshot.fields.采购员, person(beta))
  // Unrelated suppliers and unknown suppliers keep their independently assigned buyer.
  const other = await client.query<{ payload: { purchaserUnionId: string } }>(
    `INSERT INTO production_orders (payload) VALUES ($1) RETURNING payload`,
    [{ supplier: '其他', purchaserUnionId: alpha }])
  assert.equal(other.rows[0]!.payload.purchaserUnionId, alpha)
  const before = await client.query('SELECT version, updated_at FROM supplier_contracts ORDER BY id')
  await client.query('UPDATE reference_records SET payload = payload WHERE id = $1', [rosterId])
  const after = await client.query('SELECT version, updated_at FROM supplier_contracts ORDER BY id')
  assert.deepEqual(after.rows, before.rows, 'replayed unchanged roster must not touch contracts')

  const concurrent = new Client({ connectionString: process.env.DATABASE_URL })
  try {
    await concurrent.connect()
    await concurrent.query(`SET search_path TO "${schema}", public`)
    await concurrent.query("SET statement_timeout = '10s'")
    await client.query('BEGIN')
    await client.query('UPDATE reference_records SET payload = $2 WHERE id = $1', [rosterId, rosterPayload(alpha)])
    const staleWrite = concurrent.query(`UPDATE production_quotes SET purchaser_union_id = $1,
      payload = jsonb_set(payload, '{fields,采购员}', $2) WHERE supplier_name = '测试'`, [beta, JSON.stringify(person(beta))])
    await client.query('COMMIT')
    await staleWrite
    await assertPurchaser(alpha, alphaId, alphaId)
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await concurrent.end().catch(() => undefined)
  }
  await client.query(await readFile('db/migrations/117_supplier_roster_conflicting_purchasers.sql', 'utf8'))
  await client.query('UPDATE reference_records SET payload = $2 WHERE id = $1', [rosterId, rosterPayload(alpha)])
  await assertPurchaser(alpha, alphaId, alphaId)
  const duplicate = await client.query<{ id: string }>(`INSERT INTO reference_records (category, business_id, payload)
    VALUES ('供应商花名册', '2', $1) RETURNING id`, [rosterPayload(beta)])
  await assertPurchaser(alpha, alphaId, alphaId)
  assert.equal((await client.query("SELECT * FROM supplier_roster_purchaser('测试')")).rows.length, 0)
  await client.query('UPDATE production_orders SET payload = payload')
  await assertPurchaser(alpha, alphaId, alphaId)
  await client.query('UPDATE reference_records SET payload = $2 WHERE id = $1', [duplicate.rows[0]!.id, rosterPayload(alpha)])
  await assertPurchaser(alpha, alphaId, alphaId)
  await client.query('BEGIN')
  await client.query("SET LOCAL aibj.supplier_roster_batch = 'true'")
  await client.query('UPDATE reference_records SET payload = $1 WHERE category = $2', [rosterPayload(beta), '供应商花名册'])
  await assertPurchaser(alpha, alphaId, alphaId)
  await client.query('ROLLBACK')
  await client.query('UPDATE reference_records SET payload = $2 WHERE id = $1', [duplicate.rows[0]!.id, rosterPayload(beta)])
  await assertPurchaser(alpha, alphaId, alphaId)
  await client.query('UPDATE reference_records SET deleted_at = now() WHERE id = $1', [rosterId])
  await assertPurchaser(beta, betaId, alphaId)
  console.info(JSON.stringify({ ok: true, checks: 'reproducer, backfill, all statuses, clear, stale inbound, rollback, ownership, idempotence, concurrent write, duplicate conflict, duplicate identical buyer, batch deferral, delete conflict resolution', schema }))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined)
  await client.end().catch(() => undefined)
}
