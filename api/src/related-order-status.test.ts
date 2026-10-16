import assert from 'node:assert/strict'
import test from 'node:test'
import { productionRelatedOrderStatusSql, quoteOrderStatusSql, quoteRelatedOrderStatusSql, relatedOrderStatusOptions } from './related-order-status.js'

test('related order status filter options are the contract status enum', () => {
  assert.deepEqual(relatedOrderStatusOptions, ['未下发', '已下发', '已变更', '已撤回'])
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
  const extras = quoteRelatedOrderStatusSql({ quoteIdExpr: 'source.quote_id', feishuRecordIdExpr: '$3' })
  assert.match(extras, /source\.quote_id/)
  assert.match(extras, /=\s*\$3/)
})
