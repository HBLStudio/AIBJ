import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Client } from 'pg'

const connectionString = process.env.TEST_DATABASE_URL
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('descending migration keeps existing copies below sources, including nested and repeated copies', { skip: !connectionString }, async (t) => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && /test/i.test(target.pathname))
  const client = new Client({ connectionString, statement_timeout: 10_000 })
  await client.connect()
  const schema = `quote_reverse_${randomUUID().replaceAll('-', '')}`
  t.after(async () => { await client.query(`DROP SCHEMA ${schema} CASCADE`); await client.end() })
  await client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema};
    CREATE TABLE quotes (id uuid PRIMARY KEY, deleted_at timestamptz, created_at timestamptz,
      updated_at timestamptz, version integer, payload jsonb, upload_batch_id uuid, upload_seq integer);
    CREATE TABLE quote_copy_requests (source_quote_id uuid, copied_quote_id uuid);
    CREATE TABLE audit_logs (entity_type text, entity_id uuid, action text, after_value jsonb);
  `)
  const migrate = async (name: string) => client.query(await readFile(new URL(`../../db/migrations/${name}`, import.meta.url), 'utf8'))
  await migrate('122_quote_list_positions.sql')
  async function create(n: number) {
    await client.query(`INSERT INTO quotes (id, created_at, updated_at, version, payload)
      VALUES ($1, '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z', 3, '{"fields":{"SKU":"迁移验收"}}')`, [id(n)])
  }
  async function copy(n: number, source: number, receipt = true) {
    await create(n)
    await client.query('SELECT place_quote_after($1, $2)', [id(n), id(source)])
    if (receipt) await client.query('INSERT INTO quote_copy_requests VALUES ($1, $2)', [id(source), id(n)])
    await client.query(`INSERT INTO audit_logs VALUES ('quote', $1, 'quote.copy', $2)`, [id(n), { sourceQuoteId: id(source) }])
  }
  const displayed = async () => (await client.query('SELECT quote_id FROM quote_list_positions ORDER BY position DESC')).rows.map(row => row.quote_id)
  await create(1)
  await create(2)
  await copy(3, 1)
  await copy(4, 1, false) // no idempotency receipt; the copy audit still identifies its source
  await copy(5, 4)
  await copy(6, 3)
  await create(7)
  // Duplicate receipts must not duplicate a subtree. Unrelated/invalid audit data is ignored.
  await client.query('INSERT INTO quote_copy_requests VALUES ($1, $2)', [id(1), id(3)])
  await client.query(`INSERT INTO audit_logs VALUES ('quote', $1, 'quote.copy', '{"sourceQuoteId":"bad"}')`, [id(7)])
  // Conflicting receipts are not guessed from audit fallback. A relation already
  // descending must not create a reverse edge. Deleted parents retain children.
  await client.query('INSERT INTO quote_copy_requests VALUES ($1, $3), ($2, $3), ($3, $4)', [id(1), id(2), id(7), id(2)])
  await client.query('UPDATE quotes SET deleted_at = now() WHERE id = $1', [id(4)])
  const before = (await client.query('SELECT * FROM quotes ORDER BY id')).rows
  assert.deepEqual(await displayed(), [7, 2, 6, 3, 5, 4, 1].map(id))
  await client.query('BEGIN')
  await migrate('124_quote_copy_descending_position.sql')
  assert.deepEqual(await displayed(), [7, 2, 1, 4, 5, 3, 6].map(id))
  await client.query('ROLLBACK')
  assert.deepEqual(await displayed(), [7, 2, 6, 3, 5, 4, 1].map(id))
  await migrate('124_quote_copy_descending_position.sql')
  assert.deepEqual(await displayed(), [7, 2, 1, 4, 5, 3, 6].map(id))
  assert.deepEqual((await client.query('SELECT * FROM quotes ORDER BY id')).rows, before)
  assert.deepEqual((await client.query('SELECT position::integer FROM quote_list_positions ORDER BY position')).rows.map(row => row.position), [1, 2, 3, 4, 5, 6, 7])
  await copy(8, 1)
  assert.deepEqual(await displayed(), [7, 2, 1, 8, 4, 5, 3, 6].map(id))
  await migrate('124_quote_copy_descending_position.sql')
  assert.deepEqual(await displayed(), [7, 2, 1, 8, 4, 5, 3, 6].map(id))
})
