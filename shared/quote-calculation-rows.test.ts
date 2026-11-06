import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateQuoteCost, normalizeQuoteCalculationRows, parseStoredCalculation } from './quote-calculation.js'

test('stored calculation round trips reference identity, display metadata and manual values', () => {
  const rows = [{
    id: 'stone-original', groupKey: '石头明细', sourceType: 'reference',
    referenceBusinessId: 'ST-09133', referenceCategory: '石头表',
    imageUrl: '/api/reference-records/stone/image', auxiliaryInfo: '1pcs',
    unitPrice: '0', quantity: '1', subtotal: '0', note: '人工确认保留零值',
    fieldValues: { quantity: '1', unitPrice: '0' },
    referenceSnapshot: { sourceVersion: 7, fields: { 石头ID: 'ST-09133', 规格: '3*6', 石头材质: ['锆石'] } },
  }, {
    id: 'custom-original', groupKey: '其他费', sourceType: 'custom',
    auxiliaryInfo: '人工费用', unitPrice: '', quantity: '1', subtotal: '12.5', note: '保留备注',
  }]
  const calculation = calculateQuoteCost('S925', {}, rows)
  const parsed = parseStoredCalculation(JSON.parse(JSON.stringify(calculation)))
  assert.deepEqual(parsed?.inputs.rows, rows)
  assert.deepEqual(normalizeQuoteCalculationRows(parsed?.inputs.rows), rows)
  assert.equal(parsed?.result, calculation.result)
})

test('malformed reference metadata is ignored without inventing a catalog association', () => {
  const [row] = normalizeQuoteCalculationRows([{
    groupKey: '石头明细', id: {}, sourceType: 'other', referenceBusinessId: [],
    referenceCategory: null, imageUrl: false, note: {}, quantity: 0,
    referenceSnapshot: { sourceVersion: 'bad', fields: { 石头ID: 'ST-001' } }, unexpected: 'discard',
  }])
  assert.deepEqual(row, {
    groupKey: '石头明细', quantity: '0', referenceSnapshot: { fields: { 石头ID: 'ST-001' } },
  })
})
