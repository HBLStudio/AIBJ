import assert from 'node:assert/strict'
import test from 'node:test'
import {
  escapeLikePattern,
  highlightedFieldsForScope,
  isValidWorkspaceSearchScope,
  looksLikeFeishuRecordIdTerm,
  looksLikeUuidTerm,
  normalizeWorkspaceSearchScope,
  workspaceSearchScopeOptions,
} from '../../shared/workspace-search.js'
import { quoteSearchCondition, quoteSearchRankSql } from './quote-list-query.js'
import { productionSearchCondition, productionSearchRankSql } from './production-order-list-query.js'
import { contractSearchCondition, contractSearchRankSql, laborSearchCondition, laborSearchRankSql } from './labor-list-query.js'
import { listReferenceDataRecords } from './reference-data.js'

test('escapeLikePattern escapes %, _ and backslash', () => {
  assert.equal(escapeLikePattern('SKU_100%\\A'), 'SKU\\_100\\%\\\\A')
})

test('UUID and Feishu record ID term detectors ignore ordinary numbers and short strings', () => {
  assert.equal(looksLikeUuidTerm('123'), false)
  assert.equal(looksLikeUuidTerm('abc12345'), false)
  assert.equal(looksLikeUuidTerm('550e8400-e29b'), true)
  assert.equal(looksLikeFeishuRecordIdTerm('123'), false)
  assert.equal(looksLikeFeishuRecordIdTerm('record'), false)
  assert.equal(looksLikeFeishuRecordIdTerm('recAB1234'), true)
  assert.equal(looksLikeFeishuRecordIdTerm('re123'), false)
})

test('quoteSearchCondition escapes wildcards, excludes UUID/rec noise for 123, and supports scopes', () => {
  const values: string[] = []
  const add = (value: string) => { values.push(value); return `$${values.length}` }
  const all123 = quoteSearchCondition('123_a%', add, 'all')
  assert.ok(values.includes('%123\\_a\\%%'))
  assert.match(all123, /ESCAPE '\\'/)
  assert.doesNotMatch(all123, /LOWER\(q\.id::text\)/)
  assert.doesNotMatch(all123, /LOWER\(COALESCE\(q\.feishu_record_id/)

  const digitValues: string[] = []
  const digitAdd = (value: string) => { digitValues.push(value); return `$${digitValues.length}` }
  const allDigits = quoteSearchCondition('123', digitAdd, 'all')
  assert.match(allDigits, /business_record_ids/)
  assert.equal(digitValues.at(-1), '%123%')

  const skuValues: string[] = []
  const skuSql = quoteSearchCondition('123', (v) => { skuValues.push(v); return `$${skuValues.length}` }, 'sku')
  assert.match(skuSql, /fields,SKU/)
  assert.doesNotMatch(skuSql, /客户名称|产品描述|business_record_ids/)

  const uuidSql = quoteSearchCondition('550e8400-e29b', (v) => v, 'all')
  assert.match(uuidSql, /LOWER\(q\.id::text\)/)
})

test('quoteSearchRankSql prioritizes exact/prefix SKU and ID over description', () => {
  const values: string[] = []
  const sql = quoteSearchRankSql(['123'], (v) => { values.push(v); return `$${values.length}` }, 'all')
  assert.ok(sql)
  assert.match(sql, /THEN 0 WHEN .* THEN 1 WHEN .* THEN 2 ELSE 3/)
  assert.equal(quoteSearchRankSql(['123'], (v) => v, 'description'), null)
})

test('productionSearchCondition covers mabangOrder, dual SKU, remark, people and respects supplier visibility', () => {
  const noSupplierValues: string[] = []
  const noSupplier = productionSearchCondition('123_x', (v) => { noSupplierValues.push(v); return `$${noSupplierValues.length}` }, {
    businessSkuSql: 'b_sku',
    followerSkuSql: 'f_sku',
    supplierSql: null,
    searchScope: 'all',
  })
  assert.ok(noSupplierValues.includes('%123\\_x%'))
  assert.match(noSupplier, /b_sku ILIKE/)
  assert.match(noSupplier, /f_sku ILIKE/)
  assert.match(noSupplier, /mabangOrder/)
  assert.match(noSupplier, /remark/)
  assert.match(noSupplier, /follower\.name/)
  assert.match(noSupplier, /sales\.name/)
  assert.doesNotMatch(noSupplier, /supplier/i)
  assert.doesNotMatch(noSupplier, /po\.id::text/)

  assert.equal(productionSearchCondition('abc', (v) => v, { supplierSql: null, searchScope: 'supplier' }), 'FALSE')
  const withSupplier = productionSearchCondition('abc', (v) => v, { supplierSql: 'sup_expr', searchScope: 'supplier' })
  assert.match(withSupplier, /sup_expr/)

  const rankSql = productionSearchRankSql(['123'], (v) => v, { businessSkuSql: 'b_sku', followerSkuSql: 'f_sku', supplierSql: null })
  assert.ok(rankSql)
  assert.match(rankSql, /mabangOrder/)
  assert.match(rankSql, /THEN 0 WHEN .* THEN 1 WHEN .* THEN 2 ELSE 3/)
})

test('labor and contract search include legacy/related IDs, supplierNotes, scopes, and exclude rec noise', () => {
  const values: string[] = []
  const add = (value: string) => { values.push(value); return `$${values.length}` }
  const laborAll = laborSearchCondition('123', add, 'all')
  assert.match(laborAll, /legacy_labor_id/)
  assert.match(laborAll, /关联报价ID/)
  assert.match(laborAll, /labor_comments/)
  assert.match(laborAll, /business_record_ids/)
  assert.doesNotMatch(laborAll, /pq\.feishu_record_id/)

  const laborRelatedQuote = laborSearchCondition('bj202611', (v) => v, 'id')
  assert.match(laborRelatedQuote, /module = 'quotation'/)
  assert.match(laborRelatedQuote, /BJ202611%/)

  const contractAll = contractSearchCondition('123', (v) => v, 'all')
  assert.doesNotMatch(contractAll, /pq\.feishu_record_id/)
  assert.match(contractAll, /module = 'contract'/)

  const contractRec = contractSearchCondition('recABC1234', (v) => v, 'all')
  assert.match(contractRec, /pq\.feishu_record_id/)

  const contractLaborId = contractSearchCondition('GF202612030047', (v) => v, 'all')
  assert.match(contractLaborId, /bri\.module = 'labor'/)
  assert.match(contractLaborId, /bri\.record_id = l\.id/)
  const contractProductionId = contractSearchCondition('SC202612030047', (v) => v, 'id')
  assert.match(contractProductionId, /bri\.module = 'production'/)
  assert.match(contractProductionId, /production_order\.production_order_id/)

  assert.ok(laborSearchRankSql(['123'], (v) => v, 'all'))
  assert.ok(contractSearchRankSql(['123'], (v) => v, 'all'))
})

test('reference-data search escapes wildcards, supports searchScope and ranks business_id matches first', async () => {
  const captured: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      captured.push({ sql, params })
      if (sql.includes('count(*)::int AS total')) return { rows: [{ total: 0 }] }
      return { rows: [] }
    },
  } as never

  await listReferenceDataRecords(pool, '珍珠费表', { search: 'A_1% 珍珠', searchScope: '商品名' })
  const listSql = captured.find((item) => item.sql.includes('ORDER BY'))
  assert.ok(listSql)
  assert.match(listSql.sql, /ESCAPE '\\'/)
  assert.ok(listSql.params?.includes('%A\\_1\\%%'))
  assert.ok(listSql.params?.includes('%珍珠%'))
  assert.match(listSql.sql, /CASE WHEN LOWER\(COALESCE\(business_id, ''\)\) =/)
})

test('search scope helpers enforce valid scopes and supplier visibility', () => {
  assert.equal(isValidWorkspaceSearchScope('quotation', 'sku'), true)
  assert.equal(isValidWorkspaceSearchScope('quotation', 'bogus'), false)
  assert.equal(normalizeWorkspaceSearchScope('production', 'supplier', { canSeeSupplier: false }), 'all')
  assert.equal(workspaceSearchScopeOptions('production', { canSeeSupplier: false }).some((o) => o.value === 'supplier'), false)
  assert.equal(highlightedFieldsForScope('quotation', 'sku')?.has('sku'), true)
  assert.equal(highlightedFieldsForScope('quotation', 'sku')?.has('description'), false)
  assert.equal(highlightedFieldsForScope('data', 'all'), null)
  assert.equal(highlightedFieldsForScope('data', '商品名')?.has('商品名'), true)
})
