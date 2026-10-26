import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'

const config = loadConfig()
if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required')
const schema = 'verify_business_ids_' + randomUUID().replaceAll('-', '')
if (!/^verify_business_ids_[a-f0-9]{32}$/.test(schema)) throw new Error('unsafe_test_schema')
const client = new Client({ connectionString: config.DATABASE_URL })
const sources = [
  ['quotation', 'quotes', 'BJ'], ['production', 'production_orders', 'SC'],
  ['labor', 'labor_fee_confirmations', 'GF'], ['contract', 'supplier_contracts', 'HT'],
] as const
let created = false
await client.connect()
try {
  await client.query('CREATE SCHEMA ' + schema)
  created = true
  // No public fallback: missing fixtures cannot touch business tables.
  await client.query('SET search_path TO ' + schema)
  const historicIds = [randomUUID(), randomUUID(), randomUUID()]
  for (const [, table] of sources) {
    await client.query('CREATE TABLE ' + table + ' (id uuid PRIMARY KEY, external_id text UNIQUE, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, deleted_at timestamptz)')
    for (let i = 0; i < historicIds.length; i++) {
      const date = i === 2 ? '2026-10-25T16:00:00Z' : '2026-10-25T15:59:59Z'
      await client.query('INSERT INTO ' + table + ' VALUES ($1,$2,$3,$3,$4)', [historicIds[i], 'history-' + i, date, i === 1 ? date : null])
    }
  }
  await client.query('BEGIN')
  await client.query(await readFile('db/migrations/106_business_record_ids.sql', 'utf8'))
  await client.query('COMMIT')
  for (const [module, table, prefix] of sources) {
    const history = await client.query<{ record_id: string; business_id: string }>('SELECT record_id,business_id FROM business_record_ids WHERE module=$1 ORDER BY business_id', [module])
    assert.deepEqual(history.rows.map((row) => row.business_id), [prefix + '202610250001', prefix + '202610250002', prefix + '202610260001'])
    assert.equal(history.rows[2].record_id, historicIds[2])
    assert.equal(history.rows[0].record_id, [...historicIds.slice(0, 2)].sort()[0])
    assert.equal((await client.query('SELECT count(*)::integer AS count FROM ' + table + ' WHERE updated_at = created_at')).rows[0].count, 3)
  }
  const insert = async (connection: Client, table: string, id = randomUUID(), externalId = id) => {
    await connection.query('INSERT INTO ' + table + ' (id,external_id,created_at,updated_at) VALUES ($1,$2,$3,$3) ON CONFLICT (external_id) DO UPDATE SET updated_at=EXCLUDED.updated_at', [id, externalId, '2026-10-26T02:00:00Z'])
    return id
  }
  const inserted = await Promise.all(Array.from({ length: 24 }, async () => {
    const connection = new Client({ connectionString: config.DATABASE_URL })
    await connection.connect()
    try {
      await connection.query('SET search_path TO ' + schema)
      return await insert(connection, 'quotes')
    } finally { await connection.end() }
  }))
  const concurrent = await client.query('SELECT serial,business_id FROM business_record_ids WHERE module=$1 AND business_date=$2 ORDER BY serial', ['quotation', '2026-10-26'])
  assert.deepEqual(concurrent.rows.map((row) => row.serial), Array.from({ length: 25 }, (_, index) => index + 1))
  assert.equal(new Set(concurrent.rows.map((row) => row.business_id)).size, 25)
  await insert(client, 'quotes', randomUUID(), inserted[0])
  assert.equal((await client.query('SELECT last_value FROM business_record_id_counters WHERE module=$1 AND business_date=$2', ['quotation', '2026-10-26'])).rows[0].last_value, 25)
  await client.query('BEGIN')
  const rolledBackId = await insert(client, 'quotes')
  await client.query('ROLLBACK')
  assert.equal((await client.query('SELECT count(*)::integer AS count FROM business_record_ids WHERE record_id=$1', [rolledBackId])).rows[0].count, 0)
  assert.equal((await client.query('SELECT last_value FROM business_record_id_counters WHERE module=$1 AND business_date=$2', ['quotation', '2026-10-26'])).rows[0].last_value, 25)
  await client.query('UPDATE quotes SET deleted_at=now() WHERE id=$1', [inserted[0]])
  const nextId = await insert(client, 'quotes')
  assert.equal((await client.query('SELECT business_id FROM business_record_ids WHERE record_id=$1', [nextId])).rows[0].business_id, 'BJ202610260026')
  await assert.rejects(client.query('UPDATE business_record_ids SET serial=99 WHERE record_id=$1', [nextId]), /business_record_id_immutable/)
  await assert.rejects(client.query('DELETE FROM business_record_ids WHERE record_id=$1', [nextId]), /business_record_id_immutable/)
  await client.query('UPDATE business_record_id_counters SET last_value=9999 WHERE module=$1 AND business_date=$2', ['quotation', '2026-10-26'])
  await assert.rejects(insert(client, 'quotes'), /business_record_id_daily_limit_exceeded/)
  assert.equal((await client.query('SELECT count(*)::integer AS count FROM quotes')).rows[0].count, 28)
  for (const [module, table, prefix] of sources.slice(1)) {
    const id = await insert(client, table)
    assert.equal((await client.query('SELECT business_id FROM business_record_ids WHERE module=$1 AND record_id=$2', [module, id])).rows[0].business_id, prefix + '202610260002')
  }
  console.info('PASS business IDs: four modules, historical dates, midnight, deterministic backfill, 24 concurrent inserts, upsert, rollback, soft delete, immutability and overflow')
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  if (created) await client.query('DROP SCHEMA ' + schema + ' CASCADE')
  await client.end()
}
