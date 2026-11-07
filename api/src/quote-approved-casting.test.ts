import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { calculateQuoteCost, type QuoteCalculation } from '../../shared/quote-calculation.js'
import { buildApp } from './app.js'
import { loadQuoteDetailRows } from './quote-details.js'
import { resolveQuotePricing } from './quote-pricing.js'
import type { QuoteDetailRow } from './quote-detail-rows.js'

const otherFee: QuoteDetailRow = {
  id: 'other', groupKey: '其他费', sourceType: 'custom', unitPrice: '28.8', quantity: '1',
  subtotal: '', auxiliaryInfo: '', note: '', fieldValues: { unitPrice: '28.8' },
}
const fields = { 材质: '铜', 款式: '手镯', 识别结果: '{"倒模重量":"16.3g"}', 报价数量: '600' }

function fixture(initialized = true, initialRows = [otherFee]) {
  const quote = {
    id: 'approved-quote', feishu_record_id: 'approved-quote', status: 'approved', version: 11,
    final_amount: '29.95', updated_at: new Date('2026-09-23T02:18:28.770Z'),
    payload: { fields: { ...fields } as Record<string, unknown> },
  }
  let rows = structuredClone(initialRows)
  let calculation: QuoteCalculation = calculateQuoteCost('铜', fields, rows)
  let suppressed = false
  const writes: string[] = []
  const query = async (sql: string, values: unknown[] = []) => {
    if (/^\s*(INSERT|UPDATE|DELETE)\b/.test(sql)) writes.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', acting_as_role: null, user_id: 'admin' }], rowCount: 1 }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
    if (sql.includes('FROM quotes q') || sql.includes('FROM quotes WHERE') && sql.includes('FOR UPDATE')) return { rows: [structuredClone(quote)], rowCount: 1 }
    if (sql.includes('FROM quote_detail_sets')) return { rows: initialized ? [{ rows: structuredClone(rows), version: 2, casting_fee_suppressed: suppressed }] : [], rowCount: initialized ? 1 : 0 }
    if (sql.includes('FROM quote_calculations')) return { rows: [{ inputs: structuredClone(calculation), result_amount: calculation.result.toFixed(2) }], rowCount: 1 }
    if (sql.includes('INSERT INTO quote_detail_sets')) {
      rows = JSON.parse(String(values[2])) as QuoteDetailRow[]
      suppressed = Boolean(values[3])
      initialized = true
    }
    if (sql.startsWith('UPDATE quotes SET payload') || sql.trimStart().startsWith('UPDATE quotes SET payload')) {
      quote.payload = structuredClone(values[1]) as typeof quote.payload
      quote.version = Number(values[2])
      quote.final_amount = String(values[3])
    }
    if (sql.includes('INSERT INTO quote_calculations')) calculation = structuredClone(values[3]) as QuoteCalculation
    if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: quote.feishu_record_id }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  return { pool, quote, writes, saved: () => ({ rows, calculation, suppressed }) }
}

for (const initialized of [true, false]) {
  test(`approved quote preserves absent casting fee on detail and pricing reads (${initialized ? 'detail set' : 'saved calculation'})`, async () => {
    const f = fixture(initialized)
    const detail = await loadQuoteDetailRows(f.pool, f.quote, { autoRepairCastingFee: true })
    const pricing = await resolveQuotePricing(f.pool, f.quote)
    for (const calculation of [detail.calculation, pricing.calculation]) {
      assert.equal(calculation.breakdown.倒模费, 0)
      assert.equal(calculation.result, 29.95)
      assert.equal(calculation.totals.工费合计, 28.8)
      assert.deepEqual(calculation.inputs.rows.map(row => row.groupKey), ['其他费'])
    }
    assert.deepEqual(detail.rows, [otherFee])
    assert.equal(detail.castingFeeRepaired, false)
    assert.equal(detail.castingFeeSuppressed, false)
    assert.deepEqual(f.writes, [])
  })
}

test('approved saved empty details and zero-valued fees remain empty or zero on load', async () => {
  for (const initialized of [true, false]) {
    for (const rows of [[], [{ ...otherFee, unitPrice: '0', fieldValues: { unitPrice: '0' } }]]) {
      const f = fixture(initialized, rows)
      const loaded = await loadQuoteDetailRows(f.pool, f.quote, { autoRepairCastingFee: true })
      assert.equal(loaded.calculation.result, 0)
      assert.equal(loaded.rows.some(row => row.groupKey === '倒模费'), false)
      assert.deepEqual(f.writes, [])
    }
  }
})

for (const initialized of [true, false]) {
  test(`saving unrelated edits does not introduce casting costs (${initialized ? 'detail set' : 'saved calculation'})`, async () => {
    const f = fixture(initialized)
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), f.pool)
    try {
      for (const [method, suffix, payload] of [
        ['PATCH', '', { customer: '新客户' }],
        ['PUT', '/pricing-inputs', { quoteQuantity: '601' }],
        ['PUT', '/detail-rows', { rows: [{ ...otherFee, note: '确认费用' }], castingFeeSuppressed: false }],
      ] as const) {
        const response = await app.inject({ method, url: `/api/quotes/approved-quote${suffix}`, headers: { cookie: 'test_session=test' }, payload })
        assert.equal(response.statusCode, 200, response.body)
        assert.equal(f.saved().calculation.result, 29.95, suffix)
        assert.equal(f.saved().calculation.breakdown.倒模费, 0, suffix)
        assert.equal(f.saved().rows.some(row => row.groupKey === '倒模费'), false)
        assert.equal(f.saved().suppressed, false)
      }
    } finally {
      await app.close()
    }
  })
}

test('an explicitly added casting fee can be saved and reloaded on an approved quote', async () => {
  const f = fixture()
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), f.pool)
  try {
    const casting: QuoteDetailRow = {
      id: 'casting', groupKey: '倒模费', sourceType: 'custom', unitPrice: '0.4',
      quantity: '16.3', subtotal: '6.52', auxiliaryInfo: '倒模重量 × 0.4', note: '确认追加',
    }
    const response = await app.inject({
      method: 'PUT', url: '/api/quotes/approved-quote/detail-rows', headers: { cookie: 'test_session=test' },
      payload: { rows: [otherFee, casting], castingFeeSuppressed: false },
    })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(f.saved().calculation.result, 36.73)
    const reloaded = await loadQuoteDetailRows(f.pool, f.quote, { autoRepairCastingFee: true })
    assert.equal(reloaded.calculation.result, 36.73)
    assert.equal(reloaded.rows.find(row => row.groupKey === '倒模费')?.note, '确认追加')
    const removed = await app.inject({
      method: 'PUT', url: '/api/quotes/approved-quote/detail-rows', headers: { cookie: 'test_session=test' },
      payload: { rows: [otherFee], castingFeeSuppressed: true },
    })
    assert.equal(removed.statusCode, 200, removed.body)
    const afterDeletion = await loadQuoteDetailRows(f.pool, f.quote, { autoRepairCastingFee: true })
    assert.equal(afterDeletion.castingFeeSuppressed, true)
    assert.equal(afterDeletion.calculation.result, 29.95)
    assert.equal(afterDeletion.rows.some(row => row.groupKey === '倒模费'), false)
  } finally {
    await app.close()
  }
})

test('approved existing automatic fees still follow explicit weight edits, zero and clearing', async () => {
  const casting: QuoteDetailRow = {
    id: 'casting', groupKey: '倒模费', sourceType: 'custom', unitPrice: '0.4',
    quantity: '16.3', subtotal: '6.52', auxiliaryInfo: '倒模重量 × 0.4', note: '',
  }
  const f = fixture(true, [otherFee, casting])
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), f.pool)
  try {
    for (const weight of ['20', '0', '']) {
      const response = await app.inject({
        method: 'PATCH', url: '/api/quotes/approved-quote', headers: { cookie: 'test_session=test' },
        payload: { castingWeight: weight },
      })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(f.saved().calculation.breakdown.倒模费, Number(weight || 0) * 0.4)
      const reloaded = await loadQuoteDetailRows(f.pool, f.quote, { autoRepairCastingFee: true })
      assert.equal(reloaded.calculation.breakdown.倒模费, Number(weight || 0) * 0.4)
    }
  } finally {
    await app.close()
  }
})
