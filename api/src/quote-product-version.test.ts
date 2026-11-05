import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { calculateQuoteCost, type QuoteCalculation } from '../../shared/quote-calculation.js'
import { buildApp } from './app.js'
import { quoteRowFromDb } from './quote-store.js'

test('successive product saves and detail reads use the latest fields without rewriting recognition', async () => {
  const recognition = JSON.stringify({ 倒模重量: '20', 规格: '链长：7inch', 品质要求: '普通品质' })
  const quote = {
    id: 'quote-id', feishu_record_id: 'rec-quote', status: 'quote_review', version: 1,
    updated_at: new Date(), payload: { fields: { 材质: 'S925', 款式: '耳夹', 银价: '16', 银价来源: 'manual', 识别结果: recognition } as Record<string, unknown> },
  }
  let calculation: QuoteCalculation = calculateQuoteCost('S925', quote.payload.fields, [])
  const savedVersions: number[] = []
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '测试管理员', acting_as_role: null, user_id: 'admin-id' }], rowCount: 1 }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
    if (sql.includes('FROM quotes q') || sql.includes('FROM quotes WHERE') && sql.includes('FOR UPDATE')) return { rows: [structuredClone(quote)], rowCount: 1 }
    if (sql.startsWith('UPDATE quotes SET payload')) {
      quote.payload = structuredClone(values[1]) as typeof quote.payload
      quote.version = Number(values[2])
    }
    if (sql.includes('INSERT INTO quote_calculations')) {
      calculation = structuredClone(values[3]) as QuoteCalculation
      savedVersions.push(Number(values[1]))
    }
    if (sql.includes('SELECT inputs')) return { rows: [{ inputs: calculation, result_amount: calculation.result.toFixed(2) }], rowCount: 1 }
    if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: 'rec-quote' }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    for (const weight of ['23.5', '25', '0', '']) {
      const save = await app.inject({ method: 'PATCH', url: '/api/quotes/quote-id', headers: { cookie: 'test_session=session-test' }, payload: { castingWeight: weight, specification: '', qualityRequirement: '高品质' } })
      assert.equal(save.statusCode, 200, save.body)
      assert.equal(quote.payload.fields.倒模重量, weight)
      assert.equal(quote.payload.fields.识别结果, recognition)
      assert.equal(calculation.inputs.fields.倒模重量, weight)
      assert.equal(calculation.breakdown.倒模费, Number(weight || 0) * 0.4)
      const detail = await app.inject({ method: 'GET', url: '/api/quotes/quote-id', headers: { cookie: 'test_session=session-test' } })
      assert.equal(detail.statusCode, 200, detail.body)
      assert.equal(detail.json().castingWeight, weight)
      assert.equal(detail.json().specification, '')
      assert.equal(detail.json().qualityRequirement, '高品质')
      assert.equal(detail.json().recognitionResult, recognition)
      assert.equal(detail.json().pricingWeightMismatch, null)
      const listRow = quoteRowFromDb({ ...quote, calculation_inputs: calculation, calculation_result: calculation.result })
      assert.equal(listRow.totalWeight, Number(weight || 0))
    }
    assert.deepEqual(savedVersions, [2, 3, 4, 5])
    quote.payload.fields.倒模重量 = '23.5'
    const mismatch = await app.inject({ method: 'GET', url: '/api/quotes/quote-id', headers: { cookie: 'test_session=session-test' } })
    assert.deepEqual(mismatch.json().pricingWeightMismatch, { current: 23.5, priced: 0 })
    assert.deepEqual(savedVersions, [2, 3, 4, 5])
  } finally {
    await app.close()
  }
})
