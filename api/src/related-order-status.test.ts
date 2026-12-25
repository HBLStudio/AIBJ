import assert from 'node:assert/strict'
import test from 'node:test'
import { productionRelatedOrderStatusSql, quoteCategorySummarySql, quoteOrderStatusFilterSql, quoteOrderStatusSql, quoteRelatedOrderStatusSql, quoteSentFilterSql, relatedContractStatusOptions, relatedContractStatusSql, relatedOrderStatusOptions } from './related-order-status.js'

test('related order status filter options expose the combined labor, contract, and production states', () => {
  assert.deepEqual(relatedOrderStatusOptions, [
    '未下生产单',
    '未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核',
    '工费报价处理中', '工费待审核', '工费审核通过', '工费退回报价', '工费退回跟单', '已下生产单',
  ])
})

test('contract status display values match the localized list filter candidates', () => {
  assert.deepEqual(relatedContractStatusOptions, ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '已作废'])
  assert.match(relatedContractStatusSql, /THEN '已作废'/)
  assert.match(relatedContractStatusSql, /WHEN '已下发' THEN '已下发供应商'/)
  assert.match(relatedContractStatusSql, /WHEN '已变更' THEN '合同已变更'/)
  assert.match(relatedContractStatusSql, /WHEN '已撤回' THEN '撤回工费审核'/)
})

test('production related order status reads the latest production quote contract status', () => {
  const sql = productionRelatedOrderStatusSql()
  assert.match(sql, /production_quotes pq/)
  assert.match(sql, /pq\.production_record_id = po\.feishu_record_id/)
  assert.match(sql, /pq\.production_order_id = po\.id/)
  assert.match(sql, /COALESCE\(NULLIF\(BTRIM\(pq\.contract_status\), ''\), '未下发'\)/)
  assert.match(sql, /ORDER BY pq\.updated_at DESC/)
  assert.match(sql, /LIMIT 1/)
})

test('quote related order status matches 关联报价ID or production_orders.quote_id', () => {
  const sql = quoteOrderStatusSql()
  assert.match(sql, /关联报价ID/)
  assert.match(sql, /q\.feishu_record_id/)
  assert.match(sql, /po\.quote_id = q\.id/)
  assert.match(sql, /pq\.production_record_id = po\.feishu_record_id/)
  assert.match(sql, /pq\.production_order_id = po\.id/)
  assert.doesNotMatch(sql, /pq\.production_record_id = po\.feishu_record_id OR pq\.production_order_id = po\.id/)
  assert.match(sql, /WITH related AS/)
  assert.match(sql, /THEN '已下生产单'/)
  assert.match(sql, /THEN '已下发供应商'/)
  assert.match(sql, /THEN '工费待审核'/)
  assert.match(sql, /THEN '撤回工费审核'/)
  const extras = quoteRelatedOrderStatusSql({ quoteIdExpr: 'source.quote_id', feishuRecordIdExpr: '$3' })
  assert.match(extras, /source\.quote_id/)
  assert.match(extras, /=\s*\$3/)
})

test('quote category summary resolves latest related contract status set-wise', () => {
  const sql = quoteCategorySummarySql('q.deleted_at IS NULL AND q.owner_id = $1')
  assert.match(sql, /WITH scoped_quotes AS/)
  assert.match(sql, /UNION ALL/)
  assert.match(sql, /pq\.payload #>> '\{fields,关联报价ID\}'/)
  assert.match(sql, /po\.quote_id = q\.id/)
  assert.match(sql, /pq\.production_order_id = po\.id/)
  assert.match(sql, /pq\.production_record_id = po\.feishu_record_id/)
  assert.match(sql, /DISTINCT ON \(quote_id\)/)
  assert.match(sql, /ordered_quotes AS/)
  assert.match(sql, /COUNT\(\*\) FILTER \(WHERE oq\.quote_id IS NOT NULL\)/)
  assert.match(sql, /ORDER BY quote_id, updated_at DESC, production_quote_id DESC/)
  assert.match(sql, /COALESCE\(rs\.contract_status, '未下发'\) = '已下发'/)
  assert.doesNotMatch(sql, /SELECT COALESCE\(\(\s*SELECT/)
})

test('quote status cards can share the materialized search scope with category cards', () => {
  const sql = quoteCategorySummarySql('q.deleted_at IS NULL AND q.owner_id = $1', true)
  assert.match(sql, /q\.feishu_record_id, q\.status/)
  assert.doesNotMatch(sql, /SELECT q\.id, q\.feishu_record_id, q\.payload/)
  assert.match(sql, /FROM scoped_quotes GROUP BY status/)
  assert.equal(sql.match(/FROM quotes q/g)?.length, 1)
  assert.match(sql, /AS status_counts/)
})

test('sent category resolves latest records before testing the requested status', () => {
  for (const sql of [quoteSentFilterSql()]) {
    assert.match(sql, /q\.id IN \(/)
    assert.match(sql, /SELECT DISTINCT ON \(quote_id\)/)
    assert.match(sql, /ORDER BY quote_id, updated_at DESC, id DESC/)
    assert.match(sql, /pq\.production_order_id = po\.id/)
    assert.match(sql, /pq\.production_record_id = po\.feishu_record_id/)
    assert.doesNotMatch(sql, /po\.quote_id = q\.id/)
  }
})

test('order-status column filtering resolves only the current quote and reuses the displayed status', () => {
  const sql = quoteOrderStatusFilterSql('$3')
  assert.doesNotMatch(sql, /JOIN quotes linked_quote|FROM quotes candidate/)
  assert.match(sql, /po\.quote_id = q\.id/)
  assert.match(sql, /ORDER BY pq\.updated_at DESC, pq\.id DESC\s+LIMIT 1/)
  assert.match(sql, /ANY\(\$3::text\[\]\)/)
})
