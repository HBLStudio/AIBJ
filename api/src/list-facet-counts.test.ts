import assert from 'node:assert/strict'
import test from 'node:test'
import { loadListFacetCounts } from './list-facet-counts.js'

test('shared counts preserve overlap, selected category, selected status and all totals with one filtered scan', async () => {
  let calls = 0
  const result = await loadListFacetCounts({
    query: async <T extends Record<string, unknown>>(sql: string, values: unknown[]) => {
      calls++
      assert.match(sql, /WITH list_facets AS MATERIALIZED/)
      assert.equal(sql.match(/FROM source_records/g)?.length, 1)
      assert.match(sql, /WHERE owner = \$1 AND text ILIKE \$2/)
      assert.deepEqual(values, ['me', '%ring%'])
      return { rows: [
        { status: '审核通过', in_category: true, total: '2', bulk: 2, legacy: 1 },
        { status: '报价处理', in_category: true, total: '1', bulk: 1, legacy: 0 },
        { status: '审核通过', in_category: false, total: '4', bulk: 0, legacy: 2 },
      ] as unknown as T[] }
    },
  }, {
    fromSql: 'source_records', where: 'owner = $1 AND text ILIKE $2', values: ['me', '%ring%'],
    statusSql: 'status', categories: { bulk: 'is_bulk', legacy: 'is_legacy' }, category: 'bulk', status: '审核通过',
  })
  assert.equal(calls, 1)
  assert.deepEqual(result, {
    totalResult: { rows: [{ total: 2 }] }, allCountResult: { rows: [{ total: 7 }] },
    categoryResult: { rows: [{ bulk: 3, legacy: 3 }] },
    summaryResult: { rows: [{ status: '审核通过', total: 2 }, { status: '报价处理', total: 1 }] },
  })
})

test('empty shared counts produce zero totals and empty statuses', async () => {
  const result = await loadListFacetCounts({ query: async () => ({ rows: [] }) }, {
    fromSql: 'source_records', where: 'FALSE', values: [], statusSql: 'status', categories: { bulk: 'TRUE' }, category: '', status: '',
  })
  assert.equal(result.totalResult.rows[0].total, 0)
  assert.deepEqual(result.summaryResult.rows, [])
})
