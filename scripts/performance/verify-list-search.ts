import assert from 'node:assert/strict'
import type { Pool } from 'pg'
import { loadListFacetCounts } from '../../api/src/list-facet-counts.js'
import { conditionalCountsSql } from '../../api/src/list-conditional-counts.js'
import { laborCategorySql, laborFromSql, contractFromSql, payloadFieldTextSql } from '../../api/src/labor-list-query.js'
import { effectiveContractStatusSql, CONTRACT_WORKSPACE_VISIBLE_SQL } from '../../api/src/labor-workspace-access.js'
import { contractChangedSql, contractUnassignedPurchaserSql } from '../../api/src/contract-list-category.js'
import { productionListFromSqlFor } from '../../api/src/production-order-list-query.js'
import { productionViewSql } from '../../shared/production-order-workflow.js'
import { quoteCategorySummarySql } from '../../api/src/related-order-status.js'

/** Compare the optimized aggregates against independent original queries in real PostgreSQL. */
export async function verifyListSearchCounts(pool: Pool) {
  const fieldCases = [
    [{}, null], [{ fields: { SKU: null } }, null], [{ fields: { SKU: '' } }, ''],
    [{ fields: { SKU: 0 } }, '0'], [{ fields: { SKU: '0' } }, '0'],
    [{ fields: { SKU: [0] } }, '0'], [{ fields: { SKU: [{ text: '合成款号' }] } }, '合成款号'],
    [{ fields: { SKU: { '0': { text: '历史款号' } } } }, '历史款号'],
    [{ fields: { SKU: [] } }, null], [{ fields: { SKU: false } }, null],
  ] as const
  const fields = await pool.query(`SELECT ${payloadFieldTextSql('fixture.payload', 'SKU')} AS value
    FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS fixture(payload, position)
    ORDER BY fixture.position`, [JSON.stringify(fieldCases.map(([payload]) => payload))])
  assert.deepEqual(fields.rows.map(row => row.value), fieldCases.map(([, value]) => value))
  let checks = fieldCases.length
  for (const kind of ['labor', 'contract'] as const) {
    const fromSql = kind === 'labor' ? laborFromSql : contractFromSql
    const statusSql = kind === 'labor' ? 'pq.labor_status' : effectiveContractStatusSql
    const categories: Record<string, string> = kind === 'labor' ? laborCategorySql
      : { changed_total: contractChangedSql, unassigned_total: contractUnassignedPurchaserSql }
    const base = kind === 'labor' ? 'pq.deleted_at IS NULL AND l.deleted_at IS NULL'
      : `pq.deleted_at IS NULL AND c.deleted_at IS NULL AND ${CONTRACT_WORKSPACE_VISIBLE_SQL}`
    for (const extra of ['TRUE', "pq.payload #>> '{fields,SKU}' ILIKE '%PERF-5%'", 'FALSE']) {
      for (const category of ['', ...Object.keys(categories)]) {
        for (const status of ['', kind === 'labor' ? '老板审核' : '未下发']) {
          const where = `${base} AND ${extra}`
          const selected = category ? `${where} AND ${categories[category]}` : where
          const optimized = await loadListFacetCounts(pool, { fromSql, where, values: [], statusSql, categories, category, status })
          const all = await pool.query(`SELECT COUNT(*)::int AS total FROM ${fromSql} WHERE ${where}`)
          const total = await pool.query(`SELECT COUNT(*)::int AS total FROM ${fromSql} WHERE ${selected}${status ? ` AND ${statusSql} = $1` : ''}`, status ? [status] : [])
          const grouped = await pool.query(`SELECT ${statusSql} AS status, COUNT(*)::int AS total FROM ${fromSql} WHERE ${selected} GROUP BY ${statusSql}`)
          const counts = await pool.query(`SELECT ${Object.entries(categories).map(([key, condition]) => `COUNT(*) FILTER (WHERE ${condition})::int AS ${key}`).join(', ')} FROM ${fromSql} WHERE ${where}`)
          assert.equal(optimized.allCountResult.rows[0].total, all.rows[0].total)
          assert.equal(optimized.totalResult.rows[0].total, total.rows[0].total)
          assert.deepEqual(optimized.categoryResult.rows[0], counts.rows[0])
          assert.deepEqual(Object.fromEntries(optimized.summaryResult.rows.map(row => [row.status, row.total])), Object.fromEntries(grouped.rows.map(row => [row.status, row.total])))
          checks++
        }
      }
    }
  }
  for (const where of ['q.deleted_at IS NULL', "q.payload #>> '{fields,SKU}' ILIKE '%PERF-5%'", 'FALSE']) {
    const merged = await pool.query(quoteCategorySummarySql(where, true))
    const original = await pool.query(quoteCategorySummarySql(where))
    const grouped = await pool.query(`SELECT q.status, COUNT(*)::text AS total FROM quotes q WHERE ${where} GROUP BY q.status`)
    const { status_counts, ...categories } = merged.rows[0]
    assert.deepEqual(categories, original.rows[0])
    assert.deepEqual(status_counts, Object.fromEntries(grouped.rows.map(row => [row.status, row.total])))
    checks++
  }
  const conditions = Object.fromEntries((['assign', 'cad_submit', 'cad', 'supplier', 'sample', 'follow', 'product_media', 'mold_media', 'mold_confirm', 'remake', 'done', 'inbound', 'returned', 'void'] as const).map(view => [view, productionViewSql(view, 'po', false)]))
  for (const where of ['po.deleted_at IS NULL', "po.payload->>'supplier' ILIKE '%1%'", 'FALSE']) {
    const optimized = await pool.query(conditionalCountsSql(conditions, where, productionListFromSqlFor))
    const original = await pool.query(Object.entries(conditions).map(([view, condition]) => `SELECT '${view}' AS view, COUNT(*)::text AS count FROM ${productionListFromSqlFor(`${where} AND ${condition}`)} WHERE ${where} AND ${condition}`).join(' UNION ALL '))
    assert.deepEqual(Object.fromEntries(optimized.rows.map(row => [row.view, row.count])), Object.fromEntries(original.rows.map(row => [row.view, row.count])))
    checks++
  }
  return checks
}
