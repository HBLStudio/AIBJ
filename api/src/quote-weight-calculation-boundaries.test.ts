import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateQuoteCost, normalizeStoredCalculation } from '../../shared/quote-calculation.js'
import { ensureCastingFeeRow } from './quote-detail-rows.js'

test('zero and cleared weight remove automatic fees but retain manually entered subtotals', () => {
  const initial = { 材质: 'S925', 款式: '耳夹', 倒模重量: '20', 银价: '16' }
  const rows = ensureCastingFeeRow([], initial, 'S925', '耳夹')
  for (const weight of ['0', '']) {
    const fields = { ...initial, 倒模重量: weight, 识别结果: '{"倒模重量":"20"}' }
    const automatic = ensureCastingFeeRow(rows, fields, 'S925', '耳夹')
    assert.equal(automatic[0]?.quantity, '0')
    assert.equal(automatic[0]?.subtotal, '0')
    const manual = ensureCastingFeeRow([{ ...rows[0]!, subtotal: '15' }], fields, 'S925', '耳夹')
    assert.equal(manual[0]?.quantity, '0')
    assert.equal(manual[0]?.subtotal, '15')
    const stored = calculateQuoteCost('S925', initial, rows)
    assert.equal(normalizeStoredCalculation('S925', stored, fields).breakdown.倒模费, 0)
    const manuallyPriced = calculateQuoteCost('S925', initial, [{ ...rows[0]!, subtotal: '15' }])
    assert.equal(normalizeStoredCalculation('S925', manuallyPriced, fields).breakdown.倒模费, 15)
  }
})
