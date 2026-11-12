import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { parseQuoteListViewQuery, parseQuoteSearchTerms } from './quotes.js'
import {
  quoteColumnFilterExpressions,
  quoteDesignFeesSql,
  quoteMetalPriceSql,
  quotePurchaseCostSql,
  quoteSearchCondition,
  quoteSearchExpression,
  quoteSortExpressions,
} from './quote-list-query.js'

test('splits quote list search into normalized keywords', () => {
  assert.deepEqual(parseQuoteSearchTerms('  recABC12  项链   S925  '), ['recabc12', '项链', 's925'])
})

test('quote list search and sort include local SKU', () => {
  assert.match(quoteSearchExpression, /fields,SKU/)
  assert.match(quoteSearchCondition('gzr', (value) => value), /fields,旧系统ID/)
  const view = parseQuoteListViewQuery({
    filterRules: JSON.stringify([{ field: 'sku', operator: 'contains', value: 'GZR-1' }]),
    sortRules: JSON.stringify([{ field: 'sku', direction: 'asc' }]),
  })
  assert.deepEqual(view, {
    filterLogic: 'AND',
    filterRules: [{ field: 'sku', operator: 'contains', value: 'GZR-1' }],
    sortRules: [{ field: 'sku', direction: 'asc' }],
  })
})

test('quote list search, sort and select filter include quoter like salesperson', () => {
  assert.match(quoteSearchExpression, /fields,业务员/)
  assert.match(quoteSearchCondition('gzr', (value) => value), /fields,报价员/)
  assert.match(quoteSortExpressions.salesperson, /业务员/)
  assert.match(quoteSortExpressions.quoter, /报价员/)
  assert.equal(quoteColumnFilterExpressions.salesperson.type, 'select')
  assert.equal(quoteColumnFilterExpressions.quoter.type, 'select')
  assert.deepEqual(quoteColumnFilterExpressions.orderStatus.options, [
    '未下生产单',
    '未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核',
    '工费报价处理中', '工费待审核', '工费审核通过', '工费退回报价', '工费退回跟单', '已下生产单',
  ])
  assert.deepEqual(quoteColumnFilterExpressions.status.options, ['业务确认', '报价审核', '审核通过', '退回业务'])
  assert.deepEqual(quoteColumnFilterExpressions.totalWeight.options, ['已计算'])
  assert.match(quoteColumnFilterExpressions.quoter.expression, /报价员/)
  const view = parseQuoteListViewQuery({
    filterRules: JSON.stringify([{ field: 'quoter', operator: 'equals', value: '黎有妹' }]),
    sortRules: JSON.stringify([{ field: 'quoter', direction: 'asc' }]),
  })
  assert.deepEqual(view, {
    filterLogic: 'AND',
    filterRules: [{ field: 'quoter', operator: 'equals', value: '黎有妹' }],
    sortRules: [{ field: 'quoter', direction: 'asc' }],
  })
})

test('limits quote list search to eight keywords', () => {
  assert.equal(parseQuoteSearchTerms('a b c d e f g h i').length, 8)
})

test('quote list can sort and filter by business review submitted time', () => {
  assert.equal(quoteSortExpressions.reviewSubmittedAt, 'q.review_submitted_at')
  assert.equal(quoteColumnFilterExpressions.reviewSubmittedAt.type, 'date')
  assert.match(quoteColumnFilterExpressions.reviewSubmittedAt.expression, /review_submitted_at/)
  const view = parseQuoteListViewQuery({
    filterRules: JSON.stringify([{ field: 'reviewSubmittedAt', operator: 'onOrAfter', value: '2026-09-01' }]),
    sortRules: JSON.stringify([{ field: 'reviewSubmittedAt', direction: 'desc' }]),
  })
  assert.deepEqual(view, {
    filterLogic: 'AND',
    filterRules: [{ field: 'reviewSubmittedAt', operator: 'onOrAfter', value: '2026-09-01' }],
    sortRules: [{ field: 'reviewSubmittedAt', direction: 'desc' }],
  })
})

test('quote list metal, purchase and design filters read latest calculation then payload', () => {
  assert.equal(quoteColumnFilterExpressions.metalPrice.expression, quoteMetalPriceSql)
  assert.equal(quoteSortExpressions.metalPrice, quoteMetalPriceSql)
  assert.match(quoteMetalPriceSql, /quote_calculations c/)
  assert.match(quoteMetalPriceSql, /足金金价/)
  assert.match(quoteMetalPriceSql, /银价/)
  assert.equal(quoteColumnFilterExpressions.purchaseCost.expression, quotePurchaseCostSql)
  assert.match(quotePurchaseCostSql, /result_amount/)
  assert.match(quotePurchaseCostSql, /采购成本/)
  assert.equal(quoteColumnFilterExpressions.designFees.expression, quoteDesignFeesSql)
  assert.match(quoteDesignFeesSql, /版费/)
  assert.match(quoteDesignFeesSql, /画图费/)
})
test('quote search expression matches the existing trigram index', () => {
  const migration = fs.readFileSync(new URL('../../db/migrations/067_list_json_filter_indexes.sql', import.meta.url), 'utf8')
  const indexed = migration.slice(migration.indexOf('LOWER('), migration.indexOf(') gin_trgm_ops'))
  const normalize = (sql) => sql.replace(/\bq\./g, '').replace(/\s+/g, '')
  assert.equal(normalize(quoteSearchExpression), normalize(indexed))
  assert.doesNotMatch(quoteSearchExpression, /旧系统ID|报价员|business_record_ids|CONCAT_WS/)
})

test('quote search keeps legacy id and quoter without a business-id lookup for ordinary terms', () => {
  const values = []
  const normal = quoteSearchCondition('项链', (value) => { values.push(value); return '$' + values.length })
  assert.match(normal, /旧系统ID/)
  assert.match(normal, /报价员/)
  assert.doesNotMatch(normal, /business_record_ids/)
  const idValues = []
  const byId = quoteSearchCondition('bj202611020001', (value) => { idValues.push(value); return '$' + idValues.length })
  assert.match(byId, /business_record_ids/)
  assert.equal(idValues.at(-1), 'BJ202611020001%')
})
