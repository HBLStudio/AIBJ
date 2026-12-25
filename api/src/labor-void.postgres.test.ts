import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { laborCategorySql, laborColumnFilterExpressions, laborFromSql } from './labor-list-query.js'
import { laborBusinessIdJoinSql, laborSelect, relatedQuoteBusinessJoinSql } from './labor-workspace-access.js'
import { laborListStatusSql, laborVoidedSql } from './contract-void-status.js'
import { loadListFacetCounts } from './list-facet-counts.js'
import { mapLaborList } from './labor-workspace-map.js'

const connectionString = process.env.TEST_DATABASE_URL || (process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined)
const id = (value: number) => `00000000-0000-4000-8100-${String(value).padStart(12, '0')}`

test('isolated PostgreSQL projects voided production orders onto labor records without mutating saved workflow states', { skip: !connectionString }, async () => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && (/test/i.test(target.pathname) || /^\/aibj_ci_[0-9a-f]{16}$/.test(target.pathname)))
  const client = new Client({ connectionString, statement_timeout: 10000 })
  await client.connect()
  try {
    await client.query('BEGIN; SET LOCAL search_path TO pg_temp, public')
    for (const table of ['quotes', 'quote_calculations', 'users', 'roles', 'role_assignments', 'business_record_ids', 'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts']) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS)`)
    }
    const fixtures = [
      // Exact screenshot scenario: updated labor in 报价处理 with contract 已撤回, then production order voided.
      { workflow: '已作废', void: '作废', labor: '报价处理', contract: '已撤回', expectedLabor: '已作废', expectedContract: '已作废', time: true },
      { workflow: '待确认作废', void: null, labor: '报价处理', contract: '已撤回', expectedLabor: '报价处理', expectedContract: '已撤回', time: false },
      { workflow: '已作废', void: '作废', remake: '确认退货', labor: '审核通过', contract: '已下发', expectedLabor: '审核通过', expectedContract: '已下发', time: false },
      { workflow: '已作废', void: '作废', labor: '老板审核', contract: '未下发', expectedLabor: '已作废', expectedContract: '已作废', time: true },
      { workflow: '已作废', void: '作废', labor: '审核通过', contract: '已下发', expectedLabor: '已作废', expectedContract: '已作废', time: true },
      { workflow: '已作废', void: null, labor: '退回报价', contract: '未下发', expectedLabor: '已作废', expectedContract: '已作废', time: true },
      { workflow: '工费确认中', void: '作废', labor: '退回跟单', contract: '未下发', expectedLabor: '已作废', expectedContract: '已作废', time: true },
      { workflow: '已作废', void: '作废', labor: '报价处理', contract: '未下发', expectedLabor: '已作废', expectedContract: '已作废', time: false },
      { workflow: '工费确认中', void: null, labor: '报价处理', contract: '未下发', expectedLabor: '报价处理', expectedContract: '未下发', time: false },
      { workflow: '已作废', void: '作废', labor: '报价处理', contract: '已撤回', expectedLabor: '报价处理', expectedContract: '已撤回', time: false, deleted: true },
      { workflow: '已作废', void: '作废', labor: '报价处理', contract: '已撤回', expectedLabor: '已作废', expectedContract: '已作废', time: true, external: true },
    ]
    for (const [index, row] of fixtures.entries()) {
      const key = index + 1
      await client.query(
        `INSERT INTO production_orders (id, feishu_record_id, workflow_status, void_status, void_confirmed_at, remake_result, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id(key), `po-${key}`, row.workflow, row.void, row.time ? '2026-12-24T16:02:03Z' : null, row.remake ?? null, row.deleted ? '2026-12-25T01:00:00Z' : null],
      )
      await client.query(
        `INSERT INTO production_quotes (id, feishu_record_id, production_record_id, production_order_id,
           source_base_token, source_table_id, supplier_name, labor_type, labor_status, contract_status, effective_quoter_union_id, sync_status)
         VALUES ($1, $2, $3, $4, 'void-test-base', 'void-test-table', '蝶伊不锈钢', '更新工费', $5, $6, 'quoter', 'synced')`,
        [id(key), `pq-${key}`, `po-${key}`, row.external ? null : id(key), row.labor, row.contract],
      )
      await client.query(
        `INSERT INTO labor_fee_confirmations (id, production_quote_id, status, sync_status)
         VALUES ($1, $1, $2, 'synced')`,
        [id(key), row.labor],
      )
    }

    const result = await client.query(
      `SELECT ${laborSelect} FROM ${laborFromSql}
       ${laborBusinessIdJoinSql} ${relatedQuoteBusinessJoinSql} ORDER BY l.id`,
    )
    assert.equal(result.rows.length, fixtures.length)
    for (const [index, raw] of result.rows.entries()) {
      const mapped = mapLaborList(raw)
      assert.equal(mapped.laborStatus, fixtures[index]!.expectedLabor)
      assert.equal(mapped.contractStatus, fixtures[index]!.expectedContract)
      assert.equal(mapped.voidedAt, fixtures[index]!.time ? '2026-12-24T16:02:03.000Z' : null)
    }

    const where = 'pq.deleted_at IS NULL AND l.deleted_at IS NULL'
    const voidedRows = await client.query(`SELECT l.id FROM ${laborFromSql} WHERE ${where} AND ${laborVoidedSql} ORDER BY l.id`)
    assert.equal(voidedRows.rows.length, 7)

    const byStatus = await client.query(`SELECT l.id FROM ${laborFromSql} WHERE ${where} AND (${laborListStatusSql}) = '已作废' ORDER BY l.id`)
    assert.deepEqual(byStatus.rows, voidedRows.rows)

    const activeProcessing = await client.query(`SELECT l.id FROM ${laborFromSql} WHERE ${where} AND (${laborListStatusSql}) = '报价处理' ORDER BY l.id`)
    assert.equal(activeProcessing.rows.length, 3)

    const orderStatusVoided = await client.query(`SELECT l.id FROM ${laborFromSql} WHERE ${where} AND (${laborColumnFilterExpressions.orderStatus.expression}) = '已作废' ORDER BY l.id`)
    assert.deepEqual(orderStatusVoided.rows, voidedRows.rows)

    const counts = await loadListFacetCounts(client as never, {
      fromSql: laborFromSql,
      where,
      values: [],
      statusSql: laborListStatusSql,
      categories: laborCategorySql,
      category: 'voided',
      status: '',
    })
    assert.equal(counts.totalResult.rows[0].total, 7)
    assert.equal(counts.allCountResult.rows[0].total, 11)
    assert.equal(counts.categoryResult.rows[0].voided, 7)

    const saved = await client.query('SELECT labor_status, contract_status FROM production_quotes ORDER BY id')
    assert.deepEqual(saved.rows.map((row) => row.labor_status), fixtures.map((row) => row.labor))
    assert.deepEqual(saved.rows.map((row) => row.contract_status), fixtures.map((row) => row.contract))
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
