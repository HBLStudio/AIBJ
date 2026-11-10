import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { calculateQuoteCost, validateQuoteCalculationInputs } from '../../shared/quote-calculation.js'
import { buildApp } from './app.js'
import { quoteRowFromDb } from './quote-store.js'

const recognition = JSON.stringify({ 倒模重量: '2.0g以内' })
const fields = { 材质: '10K', 款式: '戒指', 足金金价: '899', 半成品重量: '0', 识别结果: recognition }
const rows = [
  { id: 'setting', groupKey: '镶工费', sourceType: 'custom', unitPrice: '12', quantity: '1', subtotal: '12' },
  { id: 'other', groupKey: '其他费', sourceType: 'custom', unitPrice: '25', quantity: '1', subtotal: '25' },
  { id: 'base', groupKey: '胚底费', sourceType: 'custom', unitPrice: '85', quantity: '1', subtotal: '85' },
]

test('an ambiguous nonempty casting weight cannot be saved as a zero-weight quote', () => {
  for (const raw of ['2.0g以内', '1-2g', '约2g', '-2g', 'abc2', '2kg']) {
    assert.equal(validateQuoteCalculationInputs('10K', { ...fields, 识别结果: JSON.stringify({ 倒模重量: raw }) }, rows),
      'quote_casting_weight_invalid', raw)
  }
})

test('confirmed casting weight overrides ambiguous recognition and agrees with stored list cost', () => {
  const confirmed = { ...fields, 倒模重量: '2.0' }
  assert.equal(validateQuoteCalculationInputs('10K', confirmed, rows), null)
  const calculation = calculateQuoteCost('10K', confirmed, rows)
  assert.equal(calculation.result, 980.19)
  assert.equal(calculation.breakdown.金值, 858.19)
  const mapped = quoteRowFromDb({ id: 'quote-id', feishu_record_id: null, status: 'approved',
    updated_at: new Date(), payload: { fields: confirmed }, calculation_inputs: calculation,
    calculation_result: calculation.result })
  assert.equal(mapped.totalWeight, 2)
  assert.equal(mapped.purchaseCost, '980.19')
  assert.equal(mapped.castingWeight, '2.0')
})

test('explicit zero and clearing retain their priority over an ambiguous historical recognition', () => {
  for (const weight of ['0', '', null]) {
    assert.equal(validateQuoteCalculationInputs('10K', { ...fields, 倒模重量: weight }, rows), null)
  }
  assert.equal(validateQuoteCalculationInputs('不锈钢', fields, rows), null)
})

for (const route of [
  { method: 'PUT', url: '/api/quotes/quote-id/pricing-inputs', payload: { goldPrice: '899' } },
  { method: 'PATCH', url: '/api/quotes/quote-id', payload: { customer: '修改客户' } },
  { method: 'PUT', url: '/api/quotes/quote-id/detail-rows', payload: { rows } },
  { method: 'POST', url: '/api/quotes/quote-id/actions', payload: { action: 'approve' } },
] as const) {
  test(`rejects ambiguous weight before persisting ${route.method} ${route.url}`, async () => {
    const statements: string[] = []
    const quote = { id: 'quote-id', feishu_record_id: 'rec-quote', status: 'quote_review',
      version: 10, owner_id: null, payload: { fields: structuredClone(fields) } }
    const calculation = calculateQuoteCost('10K', fields, rows)
    const query = async (sql: string) => {
      statements.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'test-admin', name: '测试管理员', user_id: 'test-admin-id', acting_as_role: null }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
      if (sql.includes('FROM quotes q') || sql.includes('FROM quotes WHERE') && sql.includes('FOR UPDATE')) return { rows: [structuredClone(quote)], rowCount: 1 }
      if (sql.includes('FROM quote_detail_sets')) return { rows: [{ rows: structuredClone(rows), version: 1, casting_fee_suppressed: false }], rowCount: 1 }
      if (sql.includes('FROM quote_calculations')) return { rows: [{ inputs: calculation, result_amount: '125.66' }], rowCount: 1 }
      if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: 'rec-quote' }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    }
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({ ...route, headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, 400, response.body)
      assert.equal(response.json().error, 'quote_casting_weight_invalid')
      assert.equal(statements.some((sql) => /^\s*(UPDATE|INSERT INTO)\s+(quotes|quote_calculations|quote_detail_sets|audit_logs|outbox_messages)\b/.test(sql)), false)
      assert.equal(statements.includes('COMMIT'), false)
      assert.equal(statements.includes('ROLLBACK'), true)
    } finally { await app.close() }
  })
}
