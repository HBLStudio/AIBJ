import assert from 'node:assert/strict'
import test from 'node:test'
import { loadQuoteExportRows } from './quote-export.js'
import { resolveQuotePricing } from './quote-pricing.js'

function fixture(options: { saved?: boolean; approved?: boolean; manual?: boolean } = {}) {
  const calls: string[] = []
  const quote = { id: 'quote-id', version: 4, status: options.approved ? 'approved' : 'quote_review',
    created_at: new Date('2026-09-04T00:00:00Z'), quoter_user_name: '新报价员',
    payload: { fields: { 材质: 'S925', 款式: '戒指', 银价: '15.5',
      银价来源: options.manual ? 'manual' : 'auto', 倒模重量: '4',
      识别结果: JSON.stringify({ 倒模重量: '3.5g', 执抛费: ['ZPF-0045'] }),
      旧报价明细: { 银价: '99', 采购成本: '9999', 报价员备注: '旧系统备注' } } } }
  const pool = { query: async (sql: string) => {
    calls.push(sql)
    if (sql.includes('FROM quote_detail_sets')) return options.saved
      ? { rows: [{ quote_id: quote.id, rows: [], casting_fee_suppressed: true }], rowCount: 1 }
      : { rows: [], rowCount: 0 }
    if (sql.includes('FROM silver_price_periods')) return { rows: [{ price: '13.500000' }], rowCount: 1 }
    if (sql.includes('FROM reference_records')) return { rows: [{ business_id: 'ZPF-0045', payload: { fields: { '单价(CNY)': '3' } } }], rowCount: 1 }
    if (sql.includes('FROM quote_calculations')) return { rows: [{ quote_id: quote.id, inputs: null, result_amount: '999' }], rowCount: 1 }
    if (sql.includes('FROM audit_logs')) return { rows: options.approved ? [{ entity_id: quote.id, created_at: new Date('2026-10-20T00:00:00Z') }] : [] }
    if (sql.includes('FROM quote_comments')) {
      assert.match(sql, /withdrawn_at IS NULL/)
      return { rows: [{ quote_id: quote.id, body: '新系统备注' }] }
    }
    throw new Error('unexpected_query:' + sql)
  } }
  return { quote, pool, calls }
}

test('export computes unsaved recognition rows and active silver exactly like current pricing', async () => {
  const { quote, pool, calls } = fixture()
  const pricing = await resolveQuotePricing(pool as never, quote)
  const [row] = await loadQuoteExportRows(pool as never, [quote as never])
  assert.match(row!.quoteDetails, /银价：13.500000/)
  assert.ok(row!.quoteDetails.includes('采购成本：' + pricing.calculation.result.toFixed(2)))
  assert.match(row!.quoteDetails, /预估银重：4g/)
  assert.match(row!.quoteDetails, /报价员备注：新系统备注/)
  assert.doesNotMatch(row!.quoteDetails, /9999|旧系统备注|采购成本：999/)
  assert.ok(calls.some((sql) => sql.includes('FROM reference_records')))
  assert.ok(calls.every((sql) => !/INSERT|UPDATE|DELETE/.test(sql)))
})

test('export respects saved empty details and manual or approved silver instead of stale calculations', async () => {
  for (const options of [{ saved: true, manual: true }, { saved: true, approved: true }]) {
    const { quote, pool, calls } = fixture(options)
    const pricing = await resolveQuotePricing(pool as never, quote)
    const [row] = await loadQuoteExportRows(pool as never, [quote as never])
    assert.match(row!.quoteDetails, /银价：15.5/)
    assert.ok(row!.quoteDetails.includes('采购成本：' + pricing.calculation.result.toFixed(2)))
    assert.equal(calls.some((sql) => sql.includes('FROM reference_records')), false)
    assert.match(row!.quoteDetails, options.approved ? /报价日期：2026[/]10[/]20/ : /报价日期：-/)
  }
})

test('quote export excludes withdrawn quoter notes instead of exposing them to business users', async () => {
  const { quote } = fixture()
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM quote_detail_sets')) return { rows: [], rowCount: 0 }
    if (sql.includes('FROM silver_price_periods')) return { rows: [{ price: '13.500000' }], rowCount: 1 }
    if (sql.includes('FROM reference_records')) return { rows: [{ business_id: 'ZPF-0045', payload: { fields: { '单价(CNY)': '3' } } }], rowCount: 1 }
    if (sql.includes('FROM quote_calculations')) return { rows: [{ quote_id: quote.id, inputs: null, result_amount: '999' }], rowCount: 1 }
    if (sql.includes('FROM audit_logs')) return { rows: [] }
    if (sql.includes('FROM quote_comments')) {
      assert.match(sql, /withdrawn_at IS NULL/)
      const activeComments = [{ quote_id: quote.id, body: '仍有效的较早备注' }]
      return { rows: activeComments }
    }
    throw new Error('unexpected_query:' + sql)
  } }
  const [row] = await loadQuoteExportRows(pool as never, [quote as never])
  assert.match(row!.quoteDetails, /报价员备注：仍有效的较早备注/)
  assert.doesNotMatch(row!.quoteDetails, /已撤回/)
})
