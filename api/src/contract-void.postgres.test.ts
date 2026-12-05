import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { contractFromSql, contractColumnFilterExpressions } from './labor-list-query.js'
import { contractSelect, contractBusinessIdJoinSql, relatedQuoteBusinessJoinSql } from './labor-workspace-access.js'
import { contractListStatusSql, contractVoidedSql, contractVoidedAtSql } from './contract-void-status.js'
import { loadListFacetCounts } from './list-facet-counts.js'
import { mapContractList } from './labor-workspace-map.js'

const connectionString = process.env.TEST_DATABASE_URL
const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`

test('isolated PostgreSQL executes contract void joins, dates, counts and selection without changing saved issue states', { skip: !connectionString }, async () => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && (/test/i.test(target.pathname) || /^\/aibj_ci_[0-9a-f]{16}$/.test(target.pathname)))
  const client = new Client({ connectionString, statement_timeout: 10000 })
  await client.connect()
  try {
    await client.query('BEGIN; SET LOCAL search_path TO pg_temp')
    for (const table of ['quotes', 'quote_calculations', 'users', 'roles', 'role_assignments', 'business_record_ids', 'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts']) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS)`)
    }
    const fixtures = [
      { workflow: '已作废', void: '作废', status: '已下发', expected: '已作废', time: true },
      { workflow: '待确认作废', void: null, status: '已下发', expected: '已下发', time: false },
      { workflow: '已作废', void: '作废', remake: '确认退货', status: '已下发', expected: '已下发', time: false },
      { workflow: '已作废', void: '作废', status: '已变更', expected: '已作废', time: true },
      { workflow: '已作废', void: '作废', status: '已撤回', expected: '已作废', time: true },
      { workflow: '已作废', void: null, status: '未下发', expected: '已作废', time: true },
      { workflow: '待合同下单', void: '作废', status: '已下发', expected: '已作废', time: true },
      { workflow: '已作废', void: '作废', status: '已下发', expected: '已作废', time: false },
      { workflow: '待合同下单', void: null, status: '', expected: '未下发', time: false },
      { workflow: '已作废', void: '作废', status: '已下发', expected: '已下发', time: false, deleted: true },
      { workflow: '已作废', void: '作废', status: '已下发', expected: '已作废', time: true, external: true },
    ]
    for (const [index, row] of fixtures.entries()) {
      const key = index + 1
      await client.query(`INSERT INTO production_orders (id, feishu_record_id, workflow_status, void_status, void_confirmed_at, remake_result, deleted_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id(key), `po-${key}`, row.workflow, row.void, row.time ? '2026-11-12T16:02:03Z' : null, row.remake ?? null, row.deleted ? '2026-11-13T01:00:00Z' : null])
      await client.query(`INSERT INTO production_quotes (id, feishu_record_id, production_record_id, production_order_id,
          source_base_token, source_table_id, supplier_name, labor_type, labor_status, contract_status, purchaser_union_id, sync_status)
        VALUES ($1, $2, $3, $4, 'void-test-base', 'void-test-table', '测试供应商', '原始工费', '审核通过', $5, 'buyer', 'synced')`,
        [id(key), `pq-${key}`, `po-${key}`, row.external ? null : id(key), row.status])
      await client.query(`INSERT INTO supplier_contracts (id, production_quote_id, supplier_name, final_amount, sync_status)
        VALUES ($1, $1, '测试供应商', 1, 'synced')`, [id(key)])
    }
    const result = await client.query(`SELECT ${contractSelect} FROM ${contractFromSql}
      ${contractBusinessIdJoinSql} ${relatedQuoteBusinessJoinSql} ORDER BY c.id`)
    assert.equal(result.rows.length, fixtures.length)
    for (const [index, raw] of result.rows.entries()) {
      const mapped = mapContractList(raw)
      assert.equal(mapped.contractStatus, fixtures[index].expected)
      assert.equal(mapped.voidedAt, fixtures[index].time ? '2026-11-12T16:02:03.000Z' : null)
    }
    const where = 'pq.deleted_at IS NULL AND c.deleted_at IS NULL'
    const selected = await client.query(`SELECT c.id FROM ${contractFromSql} WHERE ${where} AND ${contractVoidedSql} ORDER BY c.id`)
    assert.equal(selected.rows.length, 7)
    const byStatus = await client.query(`SELECT c.id FROM ${contractFromSql} WHERE ${where} AND (${contractListStatusSql}) = '已作废' ORDER BY c.id`)
    assert.deepEqual(byStatus.rows, selected.rows)
    const counts = await loadListFacetCounts(client as never, { fromSql: contractFromSql, where, values: [],
      statusSql: contractListStatusSql, categories: { voided_total: contractVoidedSql }, category: 'voided_total', status: '' })
    assert.equal(counts.totalResult.rows[0].total, 7)
    assert.equal(counts.allCountResult.rows[0].total, 11)
    const dates = await client.query(`SELECT c.id FROM ${contractFromSql} WHERE (${contractColumnFilterExpressions.voidedAt.expression})::date = '2026-11-13' ORDER BY ${contractVoidedAtSql} DESC NULLS LAST`)
    assert.equal(dates.rows.length, 6)
    const saved = await client.query('SELECT contract_status FROM production_quotes ORDER BY id')
    assert.deepEqual(saved.rows.map((row) => row.contract_status), fixtures.map((row) => row.status))
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
