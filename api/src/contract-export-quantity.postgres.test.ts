import assert from 'node:assert/strict'
import test from 'node:test'
import { Client, type Pool } from 'pg'
import { saveLaborFields } from './labor-field-save.js'
import { mapContractList, mapLaborDetail } from './labor-workspace-map.js'
import { toContractExportRecord, toPurchaseExportRecord } from './contract-export-mapping.js'
import { contractColumnFilterExpressions, contractSortExpressions, laborColumnFilterExpressions, laborSortExpressions } from './labor-list-query.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

const connectionString = process.env.TEST_DATABASE_URL
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('isolated quantity save, reload, filtering and contract export agree without replacing historical quantities', { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && /test/.test(target.pathname))
  const db = new Client({ connectionString, statement_timeout: 10000 })
  await db.connect()
  t.after(async () => {
    try { await db.query('DROP SCHEMA IF EXISTS contract_quantity_test CASCADE') }
    finally { await db.end() }
  })
  await db.query('DROP SCHEMA IF EXISTS contract_quantity_test CASCADE')
  await db.query('CREATE SCHEMA contract_quantity_test')
  await db.query('SET search_path TO contract_quantity_test, public')
  for (const table of [
    'users', 'roles', 'role_assignments', 'personnel_workspace_scopes', 'permission_policies',
    'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts',
    'labor_save_records', 'audit_logs',
  ]) await db.query(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS)`)
  await db.query("INSERT INTO users (id, feishu_union_id, name) VALUES ($1, 'quantity-quoter', '数量回归报价员')", [id(1)])
  await db.query("INSERT INTO roles (id, code, name) VALUES ($1, 'quoter', '报价员')", [id(2)])
  await db.query('INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $2, true)', [id(1), id(2)])
  await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
    VALUES ('quoter', 'labor', 'workspace.access', 'allow', true), ('quoter', 'labor', 'labor.save', 'allow', true)`)
  const original = { fields: { SKU: 'QUANTITY-PG', 材质: 'S925', 数量: 80, 下单数量: 80, 报价数量: 120 } }
  await db.query(`INSERT INTO production_quotes (id, source_base_token, source_table_id, payload, labor_status, contract_status, effective_quoter_union_id)
    VALUES ($1, 'isolated', 'local', $2, '报价处理', '未下发', 'quantity-quoter')`, [id(3), original])
  await db.query('INSERT INTO labor_fee_confirmations (id, production_quote_id, final_price, final_plate_fee, version) VALUES ($1, $2, 13, 0, 1)', [id(4), id(3)])
  const pool = { query: db.query.bind(db), connect: async () => ({ query: db.query.bind(db), release() {} }) } as unknown as Pool
  const row = { id: id(4), production_quote_id: id(3), feishu_record_id: null, labor_type: '原始工费' } as LaborQueryRow
  for (const [saved, display, quantity] of [['1', '1', 1], ['0', '0', 0], ['', null, '']] as const) {
    await saveLaborFields(pool, {
      row, session: { userId: id(1), unionId: 'quantity-quoter' }, roles: new Set(['quoter']),
      fields: { 下单数量: saved },
    })
    const stored = (await db.query('SELECT payload FROM production_quotes WHERE id=$1', [id(3)])).rows[0].payload
    const snapshot = (await db.query('SELECT snapshot FROM labor_fee_confirmations WHERE id=$1', [id(4)])).rows[0].snapshot
    assert.equal(stored.fields.下单数量, saved)
    assert.equal(stored.fields.数量, 80)
    assert.equal(snapshot.fields.下单数量, saved)
    const reloaded = { ...row, fields: stored.fields, final_price: 13, final_plate_fee: 0 }
    assert.equal(mapContractList(reloaded).quantity, display)
    assert.equal(mapLaborDetail(reloaded).quoteQuantity, display)
    assert.equal(toContractExportRecord(reloaded).quantity, quantity)
    assert.equal(toPurchaseExportRecord(reloaded).quantity, quantity)
    for (const expression of [laborColumnFilterExpressions.quantity.expression, contractColumnFilterExpressions.quantity.expression,
      laborSortExpressions.quantity, contractSortExpressions.quantity]) {
      const actual = (await db.query(`SELECT (${expression})::text AS quantity FROM production_quotes pq WHERE id=$1`, [id(3)])).rows[0].quantity
      assert.equal(actual, display)
    }
  }
  const cases = [
    [{ 报价数量: '3', 数量: 80 }, '3'], [{ 报价数量: '', 数量: 80 }, null],
    [{ 数量: 80 }, '80'], [{ 下单数量: null, 数量: 80 }, null],
    [{ 下单数量: [], 数量: 80 }, null], [{ 下单数量: '待确认', 数量: 80 }, null],
    [{ 下单数量: '1-2', 数量: 80 }, null], [{ 下单数量: '1,000件', 数量: 80 }, '1000'],
    [{ 下单数量: [{ text: '2', type: 'text' }], 数量: 80 }, '2'],
    [{ 下单数量: [{ text: '1', type: 'text' }, { text: '20', type: 'text' }], 数量: 80 }, '120'],
    [{ 下单数量: [{ text: ' ', type: 'text' }, { text: '0', type: 'text' }], 数量: 80 }, '0'],
    [{ 下单数量: [{ text: '', type: 'text' }, { text: ' ', type: 'text' }], 数量: 80 }, null],
  ] as const
  for (const [fields, expected] of cases) {
    const actual = (await db.query(`SELECT (${contractSortExpressions.quantity})::text AS quantity
      FROM (SELECT $1::jsonb AS payload) pq`, [{ fields }])).rows[0].quantity
    assert.equal(actual, expected, JSON.stringify(fields))
  }
  const latest = (await db.query('SELECT after_value FROM labor_save_records ORDER BY version DESC LIMIT 1')).rows[0].after_value
  assert.equal(latest.fields.下单数量, '')
  assert.equal(latest.fields.数量, 80)
  await db.query("ALTER TABLE labor_save_records ADD CONSTRAINT quantity_save_failure CHECK (action <> 'labor.fields.save') NOT VALID")
  await assert.rejects(saveLaborFields(pool, {
    row, session: { userId: id(1), unionId: 'quantity-quoter' }, roles: new Set(['quoter']), fields: { 下单数量: '2' },
  }))
  assert.equal((await db.query('SELECT payload FROM production_quotes WHERE id=$1', [id(3)])).rows[0].payload.fields.下单数量, '')
  await db.query('ALTER TABLE labor_save_records DROP CONSTRAINT quantity_save_failure')
  await db.query('DROP SCHEMA contract_quantity_test CASCADE')
})
