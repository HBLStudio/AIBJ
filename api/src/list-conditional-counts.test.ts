import assert from 'node:assert/strict'
import test from 'node:test'
import { conditionalCountsSql } from './list-conditional-counts.js'

test('overlapping counts scan once and include all facet dependencies when pruning joins', () => {
  let predicate = ''
  const sql = conditionalCountsSql({ todo: 'po.owner = $1', follow: 'current_pq.status IS NULL' }, 'po.deleted_at IS NULL', (value) => {
    predicate = value
    return 'orders po LEFT JOIN pq current_pq ON true'
  })
  assert.match(predicate, /po.deleted_at IS NULL/)
  assert.match(predicate, /current_pq.status IS NULL/)
  assert.equal(sql.match(/FROM orders/g)?.length, 1)
  assert.equal(sql.match(/COUNT\(\*\) FILTER/g)?.length, 2)
  assert.doesNotMatch(sql, /UNION ALL/)
  assert.match(sql, /'todo', counts\."todo"/)
})
