import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Client } from 'pg'
import { parseLaborConfirmationAmounts } from './labor-money.js'
import { resolveLaborBatchFinalAmounts } from './labor-batch-final-results.js'

const connectionString = process.env.TEST_DATABASE_URL

test('final price migration preserves old values and stores three decimal saves and deltas', { skip: !connectionString }, async (t) => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname) && /test/i.test(target.pathname))
  const client = new Client({ connectionString })
  await client.connect()
  t.after(() => client.end())
  await client.query(`SET search_path TO pg_temp;
    CREATE TEMP TABLE labor_fee_confirmations (
      id integer PRIMARY KEY, final_price numeric(18,2), final_plate_fee numeric(18,2),
      CHECK (final_price IS NULL OR final_price >= 0)
    );
    INSERT INTO labor_fee_confirmations VALUES (1, 3.54, 2.34), (2, 0, 0), (3, NULL, NULL),
      (4, 9999999999999999.99, NULL)`)
  const before = (await client.query('SELECT id, final_price::text FROM labor_fee_confirmations ORDER BY id')).rows
  await client.query(await readFile(new URL('../../db/migrations/125_labor_final_price_precision.sql', import.meta.url), 'utf8'))
  const after = (await client.query('SELECT id, final_price::text FROM labor_fee_confirmations ORDER BY id')).rows
  assert.deepEqual(after, before.map(row => ({ ...row, final_price: row.final_price === null ? null : `${row.final_price}0` })))
  for (const [input, expected] of [
    ['3.547', '3.547'], ['0.001', '0.001'], ['0.01667', '0.017'],
    ['1.23449', '1.234'], ['1.23450', '1.235'], ['0.00001', '0.000'], ['0', '0.000'], ['', null],
  ] as const) {
    const parsed = parseLaborConfirmationAmounts({ 最终价格: input })
    assert.equal(parsed.ok, true)
    if (!parsed.ok) throw new Error(parsed.error)
    await client.query('UPDATE labor_fee_confirmations SET final_price = $1 WHERE id = 1', [parsed.finalPrice])
    const current = (await client.query('SELECT final_price, final_plate_fee FROM labor_fee_confirmations WHERE id = 1')).rows[0]
    assert.equal(current.final_price, expected)
    assert.equal(current.final_plate_fee, '2.34')
  }
  await client.query("UPDATE labor_fee_confirmations SET final_price = '3.547' WHERE id = 1")
  for (const [operation, expected] of [['add', '3.548'], ['sub', '3.547']] as const) {
    const current = (await client.query('SELECT final_price, final_plate_fee FROM labor_fee_confirmations WHERE id = 1')).rows[0]
    const next = resolveLaborBatchFinalAmounts(current, { finalPrice: 0.001 }, operation)
    assert.equal(next.ok, true)
    if (!next.ok) throw new Error(next.error)
    await client.query('UPDATE labor_fee_confirmations SET final_price = $1 WHERE id = 1', [next.amounts.finalPrice])
    assert.equal((await client.query('SELECT final_price FROM labor_fee_confirmations WHERE id = 1')).rows[0].final_price, expected)
  }
  await assert.rejects(() => client.query('UPDATE labor_fee_confirmations SET final_price = -0.001 WHERE id = 1'), /check constraint/)
})
